import { CaseFiles } from './attachmentFiles.js';
import type { AssetDeps } from './assets.js';
import { availabilityFailure, failedPart, type CaseFailure } from './caseFailures.js';
import type { CaseFetcher } from './caseFetcher.js';
import { type CaseSnapshot, CaseSnapshotStore } from './caseSnapshotStore.js';
import { resolveToTestCase } from './contentResolver.js';
import { errorText, TestOpsError } from './errors.js';
import type { RawCase, TestCase } from './model.js';
import type { FormatProfile } from './profile.js';
import { caseMetadata } from './normalize.js';
import { scenarioLines } from './scenarioMarkdown.js';
import { rawAttachmentNames, rawAttachmentRefs } from './rawAttachmentRefs.js';
import type { TestOpsClient } from './testops/client.js';
import type { ProjectTree } from './tree.js';
import type { TreeResolver } from './treeResolver.js';

export interface ResolvedCase {
  raw: RawCase;
  tc: TestCase;
  files: CaseFiles;
  tree: ProjectTree | null;
}

interface CaseReaderDeps {
  client: TestOpsClient;
  fetcher: CaseFetcher;
  trees: TreeResolver;
  assets: AssetDeps;
  profile: FormatProfile;
  snapshots: CaseSnapshotStore | null;
  onWarn: (message: string) => void;
}

export class CaseReader {
  constructor(private readonly deps: CaseReaderDeps) {}

  private restored(copy: CaseSnapshot, reason: string): ResolvedCase {
    const id = copy.tc.id;
    this.deps.onWarn(`кейс ${id}: выдана сохранённая версия от ${copy.savedAt} — ${reason}`);
    for (const issue of copy.problems)
      this.deps.onWarn(`кейс ${id}: сохранённая версия неполная — ${issue.part}: ${issue.reason}`);
    const tree = this.deps.trees.pathNeeded(Number(copy.tc.projectId)) ? (copy.tree ?? null) : null;
    const meta = caseMetadata(copy.raw, this.deps.profile, tree);
    const tc = {
      ...meta,
      description: copy.tc.description,
      precondition: copy.tc.precondition,
      expectedResult: copy.tc.expectedResult,
      scenario: copy.tc.scenario,
      scenarioSource: copy.tc.scenarioSource,
      isLegacy: copy.tc.isLegacy,
      scenarioLines: scenarioLines(copy.tc.scenario, this.deps.profile),
      comments: copy.tc.comments,
      attachments: copy.tc.attachments,
    };
    if (copy.tree === undefined && this.deps.trees.pathNeeded(Number(copy.tc.projectId))) tc.path = copy.tc.path;
    return { raw: copy.raw, tc, tree, files: new CaseFiles(this.deps.assets, id) };
  }

  private noCopy(id: string, error: unknown): never {
    throw new TestOpsError(`кейс ${id}: TestOps недоступен, сохранённой версии нет — ${errorText(error)}`);
  }

  async one(id: string): Promise<ResolvedCase | null> {
    const copy = (await this.deps.snapshots?.load(id)) ?? null;
    try {
      const raw = await this.deps.fetcher.one(Number(id));
      return raw ? await this.resolve(raw, true, copy) : null;
    } catch (error) {
      if (!this.deps.snapshots || !availabilityFailure(error)) throw error;
      return copy ? this.restored(copy, errorText(error)) : this.noCopy(id, error);
    }
  }

  async raw(id: string): Promise<RawCase | null> {
    if (!this.deps.snapshots) return this.deps.fetcher.one(Number(id));
    const copy = await this.deps.snapshots.load(id);
    try {
      const raw = await this.deps.fetcher.one(Number(id));
      const failure = raw && this.deps.client.failuresOf?.(raw).find((part) => part.unavailable);
      const blocked = raw && this.deps.client.failuresOf?.(raw).some((part) => part.blocked);
      return failure && !blocked && copy?.complete ? this.restored(copy, failure.reason).raw : raw;
    } catch (error) {
      if (!availabilityFailure(error)) throw error;
      return copy ? this.restored(copy, errorText(error)).raw : this.noCopy(id, error);
    }
  }

  private async tree(project: number): Promise<{ tree: ProjectTree | null; problems: CaseFailure[] }> {
    if (!Number.isFinite(project)) return { tree: null, problems: [] };
    if (this.deps.snapshots && !this.deps.trees.pathNeeded(project)) return { tree: null, problems: [] };
    try {
      const tree = await this.deps.trees.working(project);
      const failure = this.deps.trees.failureOf(project);
      return { tree, problems: failure ? [failure] : [] };
    } catch (error) {
      if (!this.deps.snapshots || !availabilityFailure(error)) throw error;
      return { tree: null, problems: [failedPart('дерево разделов', error)] };
    }
  }

  private async save(result: ResolvedCase, problems: CaseFailure[]): Promise<void> {
    if (!this.deps.snapshots) return;
    try {
      const saved = await this.deps.snapshots.save(
        result.raw,
        result.tc,
        result.files.usedFiles(),
        problems,
        result.tree,
      );
      if (problems.length) {
        const state = saved ? 'сохранена неполная версия' : 'полная сохранённая копия не заменена';
        this.deps.onWarn(
          `кейс ${result.tc.id}: ${state} — ${problems.map((part) => `${part.part}: ${part.reason}`).join('; ')}`,
        );
      }
    } catch (error) {
      this.deps.onWarn(`кейс ${result.tc.id}: сохранение версии не выполнено — ${errorText(error)}`);
    }
  }

  async resolve(raw: RawCase, fallback = false, copy: CaseSnapshot | null = null): Promise<ResolvedCase> {
    const failures = this.deps.client.failuresOf?.(raw) ?? [];
    const first = failures.find((issue) => issue.unavailable);
    if (fallback && copy?.complete && first && !failures.some((issue) => issue.blocked))
      return this.restored(copy, first.reason);
    const { tree, problems } = await this.tree(Number(raw.overview.projectId));
    const files = new CaseFiles(this.deps.assets, String(raw.overview.id), rawAttachmentNames(raw));
    const tc = await resolveToTestCase(
      raw,
      this.deps.profile,
      {
        fetchAttachment: (id, shared) => files.text(id, shared),
        baseUrl: this.deps.assets.baseUrl,
        onWarn: this.deps.onWarn,
      },
      tree,
    );
    tc.attachments = await files.sync(tc, rawAttachmentRefs(raw, tc.scenarioSource));
    const issues = [...failures, ...problems, ...files.problems()];
    const result = { raw, tc, tree, files };
    const outage = issues.find((issue) => issue.unavailable);
    if (fallback && copy?.complete && outage && !issues.some((issue) => issue.blocked))
      return this.restored(copy, outage.reason);
    await this.save(result, issues);
    return result;
  }
}
