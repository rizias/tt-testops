import { copyAttachments, type SavedAttachment } from './attachmentFiles.js';
import type { AssetDeps } from './assets.js';
import { auditCase, scenarioStateOf } from './audit.js';
import { AttachmentStore } from './attachmentStore.js';
import { CaseFetcher } from './caseFetcher.js';
import { CaseReader, type ResolvedCase } from './caseReader.js';
import { CaseSnapshotStore } from './caseSnapshotStore.js';
import { type AppConfig, resolveProject } from './config.js';
import { buildFilterRows, type FilterRow } from './filterRows.js';
import { countSources, fieldValues } from './gatewayCatalog.js';
import { type HtmlCase, renderBatchHtml, renderCaseHtml } from './html.js';
import { type HtmlAttachment, prepareHtmlAssets } from './htmlAssets.js';
import { filterBlock } from './htmlFilter.js';
import type { RawCase, TestCase } from './model.js';
import { defaultProfile, type FormatProfile } from './profile.js';
import {
  type FoundValue,
  findValues,
  type ProjectOverview,
  type ProjectReport,
  projectOverview,
  projectReport,
} from './reference.js';
import { renderBatch, renderCase } from './render.js';
import { buildFilterLink } from './links.js';
import type { Source } from './sources.js';
import { type CustomField, type CustomFieldValue, TestOpsClient } from './testops/client.js';
import { FetchPort } from './testops/port.js';
import { DEFAULT_TIMEOUT_MS } from './settingsSchema.js';
import type { ProjectTree, TreeChoice } from './tree.js';
import { TreeResolver } from './treeResolver.js';

export type { ProjectOverview, ProjectReport } from './reference.js';

const warn = (message: string): void => {
  process.stderr.write(`Предупреждение: ${message}\n`);
};

export class Gateway {
  private readonly client: TestOpsClient;
  private readonly store: AttachmentStore | null;
  private readonly trees: TreeResolver;
  private readonly fetcher: CaseFetcher;
  private filter: FilterRow[] = [];
  private htmlFiles: HtmlAttachment[] = [];
  private readonly assets: AssetDeps;
  private readonly reader: CaseReader;

  constructor(
    private readonly cfg: AppConfig,
    client: TestOpsClient | undefined = undefined,
    private readonly profile: FormatProfile = defaultProfile,
    store: AttachmentStore | null = null,
    private readonly onWarn: (message: string) => void = warn,
    snapshots: CaseSnapshotStore | null = null,
  ) {
    this.store = store;
    this.client = client ?? new TestOpsClient(cfg, undefined, onWarn, store);
    this.assets = {
      client: this.client,
      store: this.store,
      baseUrl: cfg.baseUrl,
      onWarn: this.onWarn,
    };
    this.trees = new TreeResolver(cfg, this.client, this.store, this.onWarn);
    this.fetcher = new CaseFetcher(cfg, this.client, this.onWarn);
    this.reader = new CaseReader({
      client: this.client,
      fetcher: this.fetcher,
      trees: this.trees,
      assets: this.assets,
      profile: this.profile,
      snapshots,
      onWarn: this.onWarn,
    });
  }

  static fromConfig(cfg: AppConfig, profile: FormatProfile, saveCases = false): Gateway {
    const lockMs = cfg.timeouts?.lockMs ?? DEFAULT_TIMEOUT_MS;
    const store = new AttachmentStore(cfg.profileDir, lockMs);
    const client = new TestOpsClient(
      cfg,
      new FetchPort(saveCases ? (cfg.timeouts?.idleMs ?? DEFAULT_TIMEOUT_MS) : 0),
      warn,
      store,
    );
    const snapshots = saveCases ? new CaseSnapshotStore(cfg.profileDir, cfg.baseUrl, warn, lockMs) : null;
    return new Gateway(cfg, client, profile, store, warn, snapshots);
  }

  projectIdOf(project?: string): number {
    return resolveProject(this.cfg, project);
  }

  projectTrees(projectId: number): Promise<ProjectTree[]> {
    return this.trees.all(projectId);
  }

  workingTreeOf(projectId: number): Promise<ProjectTree | null> {
    return this.trees.working(projectId);
  }

  useTree(flag: TreeChoice, fromLinks: Record<string, number>, required: boolean): void {
    this.trees.use(flag, fromLinks, required);
  }

  async getTestCase(id: string): Promise<string | null> {
    const found = await this.reader.one(id);
    if (!found) return null;
    const { tc, raw } = found;
    const marks = this.profile.showMarks ? auditCase(tc, raw).map((a) => a.message) : [];
    return renderCase(tc, this.profile, marks, this.cfg.baseUrl, this.projectName(tc.projectId), this.cfg.people);
  }

  async getTestCasesList(sources: Source[], limit?: number): Promise<string> {
    await this.trees.requireFor(sources.map((s) => s.project));
    const cases = await this.fetchWithFilter(sources, limit);
    if (!cases.length) return 'По данному запросу кейсов не найдено.';
    const resolved: TestCase[] = [];
    for (const raw of cases) resolved.push((await this.reader.resolve(raw)).tc);
    return renderBatch(cases, this.profile, this.cfg.baseUrl, resolved, (id) => this.projectName(id), this.cfg.people);
  }

  filterRows(): FilterRow[] {
    return this.filter;
  }

  private async fetchWithFilter(sources: Source[], limit?: number): Promise<RawCase[]> {
    const cases = await this.fetcher.fetchSources(sources, limit);
    const deps = { cfg: this.cfg, client: this.client, onWarn: this.onWarn };
    this.filter = await buildFilterRows(deps, sources, (s) => this.fetcher.resultOf(s));
    return cases;
  }

  private projectName(projectId: number | null): string | null {
    return projectId === null ? null : (this.cfg.projects[String(projectId)] ?? null);
  }

  async getTestCaseRaw(id: string): Promise<RawCase | null> {
    return this.reader.raw(id);
  }

  async saveAttachments(id: string, dir?: string): Promise<SavedAttachment[] | null> {
    const raw = await this.fetcher.one(Number(id));
    if (!raw) return null;
    const { tc } = await this.reader.resolve(raw);
    return copyAttachments(tc.attachments, dir);
  }

  async getTestCaseHtml(id: string): Promise<string | null> {
    const resolved = await this.reader.one(id);
    if (!resolved) return null;
    const { tc, raw } = resolved;
    const html = prepareHtmlAssets([resolved]);
    this.htmlFiles = html.files;
    return renderCaseHtml(
      { tc, state: scenarioStateOf(tc, raw) },
      this.profile,
      html.assets,
      this.cfg.baseUrl,
      this.cfg.people,
    );
  }

  async getTestCasesHtml(sources: Source[], limit?: number): Promise<string> {
    await this.trees.requireFor(sources.map((s) => s.project));
    const cases = await this.fetchWithFilter(sources, limit);
    const items: HtmlCase[] = [];
    const resolved: ResolvedCase[] = [];
    for (const raw of cases) {
      const one = await this.reader.resolve(raw);
      resolved.push(one);
      items.push({ tc: one.tc, state: scenarioStateOf(one.tc, raw) });
    }
    const html = prepareHtmlAssets(resolved);
    this.htmlFiles = html.files;
    return renderBatchHtml(
      items,
      this.profile,
      html.assets,
      this.cfg.baseUrl,
      this.cfg.projects,
      this.cfg.people,
      filterBlock(this.filter),
    );
  }

  projects(): Promise<ProjectReport> {
    return projectReport(this.client, this.cfg.projects);
  }

  htmlAttachments(): HtmlAttachment[] {
    return this.htmlFiles;
  }

  overview(project?: number | string): Promise<ProjectOverview> {
    return projectOverview(this.client, resolveProject(this.cfg, project));
  }

  findValues(text: string, project?: number | string): Promise<FoundValue[]> {
    return findValues(this.client, resolveProject(this.cfg, project), text);
  }

  countSources(sources: Source[]): Promise<Array<{ project: number; count: number }>> {
    return countSources(this.cfg, this.client, sources);
  }

  fields(project?: number | string): Promise<CustomField[]> {
    return this.client.fetchCustomFields(resolveProject(this.cfg, project));
  }

  fieldValues(name: string, project?: number | string): Promise<CustomFieldValue[]> {
    return fieldValues(this.client, resolveProject(this.cfg, project), name);
  }

  linkFor(source: Source): string {
    return buildFilterLink(this.cfg.baseUrl, resolveProject(this.cfg, source.project), source);
  }
}
