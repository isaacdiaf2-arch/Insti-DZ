import { describe, it, expect } from "vitest";
import {
  completeLessonForStudent,
  completeLessonInputSchema,
} from "../../lib/curriculum.functions";

function createLessonTestDb(seed?: {
  user_roles?: Array<Record<string, any>>;
  lessons?: Array<Record<string, any>>;
  lesson_completions?: Array<Record<string, any>>;
}) {
  const store: Record<string, Array<Record<string, any>>> = {
    user_roles: seed?.user_roles ? [...seed.user_roles] : [],
    lessons: seed?.lessons ? [...seed.lessons] : [],
    lesson_completions: seed?.lesson_completions ? [...seed.lesson_completions] : [],
  };

  function makeChain(table: string) {
    const filters: Array<(row: Record<string, any>) => boolean> = [];
    let pendingUpsert: Array<Record<string, any>> | null = null;
    let upsertConflict: string | null = null;

    const applyFilters = () =>
      (store[table] ?? []).filter((row) => filters.every((fn) => fn(row)));

    const execute = async (): Promise<any> => {
      if (pendingUpsert) {
        store[table] = store[table] ?? [];
        const conflictCols = (upsertConflict ?? "id").split(",").map((c) => c.trim());
        for (const item of pendingUpsert) {
          const existing = store[table].find((r) =>
            conflictCols.every((c) => r[c] === item[c]),
          );
          if (existing) {
            Object.assign(existing, item);
          } else {
            store[table].push({ id: crypto.randomUUID(), ...item });
          }
        }
        return { data: pendingUpsert[0], error: null };
      }
      const rows = applyFilters();
      return { data: rows, error: null, count: rows.length };
    };

    const chain: any = {
      select: () => chain,
      upsert: (payload: any, opts?: { onConflict?: string }) => {
        pendingUpsert = Array.isArray(payload) ? payload : [payload];
        upsertConflict = opts?.onConflict ?? null;
        return chain;
      },
      eq: (col: string, val: any) => {
        filters.push((r) => r[col] === val);
        return chain;
      },
      maybeSingle: async () => {
        const res = await execute();
        const row = Array.isArray(res.data) ? (res.data[0] ?? null) : res.data;
        return { data: row, error: null };
      },
      then: (resolveFn: any, rejectFn: any) => execute().then(resolveFn, rejectFn),
    };

    return chain;
  }

  return {
    store,
    from: (table: string) => makeChain(table),
  } as any;
}

describe("Item 0.1 — completeLesson IDOR & Race Hardening", () => {
  const INST_A = "11111111-1111-4111-8111-111111111111";
  const INST_B = "22222222-2222-4222-8222-222222222222";
  const STUDENT_A = "33333333-3333-4333-8333-333333333333";
  const TEACHER_A = "44444444-4444-4444-8444-444444444444";

  const LESSON_A_PUBLISHED = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
  const LESSON_A_UNPUBLISHED = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
  const LESSON_B_PUBLISHED = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
  const LESSON_MISSING = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1";

  it("rejects client-supplied institutionId or userId in completeLesson input schema", () => {
    expect(completeLessonInputSchema.safeParse({ lessonId: LESSON_A_PUBLISHED }).success).toBe(true);
    expect(
      completeLessonInputSchema.safeParse({
        lessonId: LESSON_A_PUBLISHED,
        institutionId: INST_B,
      }).success,
    ).toBe(false);
    expect(
      completeLessonInputSchema.safeParse({
        lessonId: LESSON_A_PUBLISHED,
        userId: STUDENT_A,
      }).success,
    ).toBe(false);
  });

  it("rejects lessons belonging to another institution (IDOR) and writes nothing", async () => {
    const db = createLessonTestDb({
      user_roles: [{ user_id: STUDENT_A, role: "student", institution_id: INST_A }],
      lessons: [
        { id: LESSON_B_PUBLISHED, institution_id: INST_B, published: true },
      ],
    });

    await expect(
      completeLessonForStudent(
        db,
        { userId: STUDENT_A, roles: ["student"], institutionId: INST_A },
        LESSON_B_PUBLISHED,
      ),
    ).rejects.toThrow(/خارج مؤسستك|غير مصرح/);

    expect(db.store.lesson_completions).toHaveLength(0);
  });

  it("rejects unpublished lessons even inside the student's own institution", async () => {
    const db = createLessonTestDb({
      user_roles: [{ user_id: STUDENT_A, role: "student", institution_id: INST_A }],
      lessons: [
        { id: LESSON_A_UNPUBLISHED, institution_id: INST_A, published: false },
      ],
    });

    await expect(
      completeLessonForStudent(
        db,
        { userId: STUDENT_A, roles: ["student"], institutionId: INST_A },
        LESSON_A_UNPUBLISHED,
      ),
    ).rejects.toThrow(/غير منشور/);

    expect(db.store.lesson_completions).toHaveLength(0);
  });

  it("rejects non-existent lessons and non-student callers", async () => {
    const db = createLessonTestDb({
      user_roles: [
        { user_id: STUDENT_A, role: "student", institution_id: INST_A },
        { user_id: TEACHER_A, role: "teacher", institution_id: INST_A },
      ],
      lessons: [
        { id: LESSON_A_PUBLISHED, institution_id: INST_A, published: true },
      ],
    });

    await expect(
      completeLessonForStudent(
        db,
        { userId: STUDENT_A, roles: ["student"], institutionId: INST_A },
        LESSON_MISSING,
      ),
    ).rejects.toThrow(/غير موجود/);

    await expect(
      completeLessonForStudent(
        db,
        { userId: TEACHER_A, roles: ["teacher"], institutionId: INST_A },
        LESSON_A_PUBLISHED,
      ),
    ).rejects.toThrow(/للطلاب فقط/);

    expect(db.store.lesson_completions).toHaveLength(0);
  });

  it("allows completing a published lesson in the student's DB-verified institution and stays idempotent", async () => {
    const db = createLessonTestDb({
      user_roles: [{ user_id: STUDENT_A, role: "student", institution_id: INST_A }],
      lessons: [
        { id: LESSON_A_PUBLISHED, institution_id: INST_A, published: true },
      ],
    });

    // Even if caller.institutionId claims INST_B, authoritative student role in DB binds to INST_A
    const res1 = await completeLessonForStudent(
      db,
      { userId: STUDENT_A, roles: ["student"], institutionId: INST_B },
      LESSON_A_PUBLISHED,
    );
    const res2 = await completeLessonForStudent(
      db,
      { userId: STUDENT_A, roles: ["student"], institutionId: INST_A },
      LESSON_A_PUBLISHED,
    );

    expect(res1).toEqual({ ok: true });
    expect(res2).toEqual({ ok: true });
    expect(db.store.lesson_completions).toHaveLength(1);
    expect(db.store.lesson_completions[0]).toMatchObject({
      institution_id: INST_A,
      lesson_id: LESSON_A_PUBLISHED,
      student_id: STUDENT_A,
    });
  });

  it("uses a single atomic CTE INSERT..SELECT in PostgreSQL mode to prevent TOCTOU races", async () => {
    const capturedQueries: string[] = [];
    const baseDb = createLessonTestDb({
      user_roles: [{ user_id: STUDENT_A, role: "student", institution_id: INST_A }],
    });

    const sqlMock = async (strings: TemplateStringsArray, ..._values: any[]) => {
      capturedQueries.push(strings.join("?"));
      return [
        {
          found_count: 1,
          lesson_institution_id: INST_A,
          lesson_published: true,
          completion_id: "99999999-9999-4999-8999-999999999999",
        },
      ];
    };

    const res = await completeLessonForStudent(
      { ...baseDb, sql: sqlMock },
      { userId: STUDENT_A, roles: ["student"], institutionId: INST_A },
      LESSON_A_PUBLISHED,
    );
    expect(res).toEqual({ ok: true });
    expect(capturedQueries).toHaveLength(1);
    expect(capturedQueries[0]).toContain("INSERT INTO public.lesson_completions");
    expect(capturedQueries[0]).toContain("WHERE tl.institution_id =");
    expect(capturedQueries[0]).toContain("AND tl.published = true");
    expect(capturedQueries[0]).toContain("ON CONFLICT (lesson_id, student_id)");

    // Simulate atomic CTE rejecting cross-institution or concurrently unpublished lesson
    const rejectCrossTenantDb = {
      ...baseDb,
      sql: async () => [
        {
          found_count: 1,
          lesson_institution_id: INST_B,
          lesson_published: true,
          completion_id: null,
        },
      ],
    };
    await expect(
      completeLessonForStudent(
        rejectCrossTenantDb,
        { userId: STUDENT_A, roles: ["student"], institutionId: INST_A },
        LESSON_B_PUBLISHED,
      ),
    ).rejects.toThrow(/خارج مؤسستك/);

    const rejectUnpublishedDb = {
      ...baseDb,
      sql: async () => [
        {
          found_count: 1,
          lesson_institution_id: INST_A,
          lesson_published: false,
          completion_id: null,
        },
      ],
    };
    await expect(
      completeLessonForStudent(
        rejectUnpublishedDb,
        { userId: STUDENT_A, roles: ["student"], institutionId: INST_A },
        LESSON_A_UNPUBLISHED,
      ),
    ).rejects.toThrow(/غير منشور/);
  });
});
