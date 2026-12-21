import { z } from 'zod';
import { CASE_FILE_NAME } from './attachmentFiles.js';
import type { RawCase, RichNode, ScenarioStep } from './model.js';

export const snapshotFileName = z.string().regex(CASE_FILE_NAME);
const rich: z.ZodType<RichNode> = z.lazy(() =>
  z
    .object({
      type: z.string().optional(),
      text: z.string().optional(),
      attrs: z
        .object({
          src: z.string().optional(),
          url: z.string().optional(),
          alt: z.string().optional(),
          name: z.string().optional(),
        })
        .passthrough()
        .optional(),
      marks: z
        .array(
          z.object({
            type: z.string().optional(),
            attrs: z.object({ href: z.string().optional(), kind: z.string().optional() }).passthrough().optional(),
          }),
        )
        .optional(),
      content: z.array(rich).optional(),
    })
    .transform((value) => value as RichNode),
);

const extras = z.array(
  z.union([
    z.object({ kind: z.literal('link'), markdown: z.string() }),
    z.object({
      kind: z.literal('file'),
      markdown: z.string(),
      download: z.object({ key: z.number(), name: z.string() }).optional(),
    }),
    z.object({ kind: z.literal('text'), text: z.string(), csv: z.enum(['expanded', 'preview']).optional() }),
    z.object({ kind: z.literal('lost'), id: z.number() }),
  ]),
);

const step: z.ZodType<ScenarioStep> = z.lazy(() =>
  z.object({
    origin: z.enum(['editor', 'text']),
    text: z.string(),
    rich: rich.nullable(),
    shared: z.boolean(),
    bare: z.boolean(),
    extras,
    expected: z
      .union([
        z.object({ kind: z.literal('items'), items: z.array(step), extras: extras.default([]) }),
        z.object({
          kind: z.literal('text'),
          text: z.string(),
          rich: rich.nullable(),
          extras: extras.default([]),
          csv: z.boolean().optional(),
        }),
      ])
      .nullable(),
    children: z.array(step),
  }),
);

const model = z.object({
  id: z.string().regex(/^\d+$/),
  name: z.string(),
  projectId: z.number().nullable(),
  path: z.array(z.string()),
  status: z.string(),
  automated: z.boolean(),
  layer: z.string(),
  tags: z.array(z.string()),
  linkRefs: z.array(z.object({ name: z.string(), url: z.string() })),
  issues: z.array(
    z.object({ key: z.string(), summary: z.string(), status: z.string(), closed: z.boolean(), url: z.string() }),
  ),
  people: z.array(z.object({ name: z.string(), role: z.string() })),
  relatedCases: z.array(
    z.object({ id: z.string(), name: z.string(), kind: z.string(), projectId: z.number().nullable() }),
  ),
  attributes: z.array(z.object({ name: z.string(), value: z.string() })),
  isLegacy: z.boolean(),
  description: z.string(),
  precondition: z.string(),
  expectedResult: z.string(),
  scenarioSource: z.enum(['newSteps', 'inlineSteps', 'empty', 'autotestRun']),
  scenario: z.union([
    z.object({ kind: z.enum(['steps', 'autotest']), steps: z.array(step), extras: extras.default([]) }),
    z.object({ kind: z.literal('empty'), fetchError: z.boolean(), extras: extras.default([]) }),
  ]),
  scenarioLines: z.array(z.string()),
  comments: z.array(z.object({ id: z.string(), author: z.string(), createdAt: z.string(), body: z.string() })),
  attachments: z.array(z.object({ key: z.number().int(), path: snapshotFileName.nullable() })),
});

const text = z.string().nullish();
const named = z.object({ name: text }).passthrough();
const raw = z
  .object({
    overview: z
      .object({
        id: z.number().int(),
        projectId: z.number().nullish(),
        name: text,
        description: text,
        precondition: text,
        expectedResult: text,
        automated: z.boolean().nullish(),
        hasManualScenario: z.boolean().nullish(),
        status: named.nullish(),
        layer: named.nullish(),
        testLayer: named.nullish(),
        layerName: text,
        tags: z.array(named).nullish(),
        links: z.array(z.object({ name: text, url: text }).passthrough()).nullish(),
        issues: z
          .array(
            z
              .object({
                name: text,
                displayName: text,
                summary: text,
                status: text,
                closed: z.boolean().nullish(),
                url: text,
              })
              .passthrough(),
          )
          .nullish(),
        members: z.array(z.object({ name: text, role: named.nullish() }).passthrough()).nullish(),
        customFields: z
          .array(
            z
              .object({
                name: text,
                customField: named.extend({ id: z.number().nullish(), singleSelect: z.boolean().nullish() }).nullish(),
              })
              .passthrough(),
          )
          .nullish(),
      })
      .passthrough(),
    steps: z
      .object({ attachments: z.record(z.string(), z.object({ name: text }).passthrough()).nullish() })
      .passthrough()
      .nullable(),
    relations: z
      .array(
        z
          .object({
            type: text,
            target: z
              .object({ id: z.union([z.number(), z.string()]).optional(), name: text, projectId: z.number().nullish() })
              .passthrough()
              .nullish(),
          })
          .passthrough(),
      )
      .nullish(),
  })
  .passthrough()
  .transform((value) => value as unknown as RawCase);

export const caseSnapshotSchema = z
  .object({
    version: z.literal(1),
    server: z.string(),
    savedAt: z.iso.datetime(),
    complete: z.boolean(),
    tree: z
      .object({ id: z.number(), name: z.string(), fields: z.array(z.object({ id: z.number(), name: z.string() })) })
      .nullable()
      .optional(),
    raw,
    tc: model,
    problems: z.array(
      z.object({ part: z.string(), reason: z.string(), unavailable: z.boolean(), blocked: z.boolean().optional() }),
    ),
    files: z.array(
      z.object({
        key: z.number().int(),
        name: snapshotFileName,
        digest: z.string().regex(/^[a-f0-9]{64}$/),
        bytes: z.number().int().nonnegative(),
      }),
    ),
  })
  .refine((value) => value.tc.id === String(value.raw.overview.id))
  .refine((value) => {
    const names = new Map(value.files.map((file) => [file.key, file.name]));
    if (names.size !== value.files.length) return false;
    const keysMatch = value.files.every((file) =>
      file.name.startsWith(`${file.key < 0 ? 'shared-' : ''}${Math.abs(file.key)}.`),
    );
    return keysMatch && value.tc.attachments.every((file) => file.path === null || names.get(file.key) === file.path);
  });

export type StoredCaseSnapshot = z.infer<typeof caseSnapshotSchema>;
