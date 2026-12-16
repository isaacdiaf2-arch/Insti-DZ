export const DEMO_INSTITUTION_ID = "00000000-0000-0000-0000-000000000001";
export const DEMO_INSTITUTION_EMAIL = "demo@studydz.dz";
export const DEMO_INSTITUTION_NAME = "مؤسسة Insti DZ التجريبية";

export const DEMO_ACCOUNT_IDS = {
  institution_admin: "11111111-1111-1111-1111-111111111111",
  teacher: "22222222-2222-2222-2222-222222222222",
  student: "33333333-3333-3333-3333-333333333333",
} as const;

const DEMO_USER_ID_SET = new Set<string>(Object.values(DEMO_ACCOUNT_IDS));

export function isDemoInstitutionId(institutionId: string | null | undefined): boolean {
  return typeof institutionId === "string" && institutionId.toLowerCase() === DEMO_INSTITUTION_ID;
}

export function isDemoUserId(userId: string | null | undefined): boolean {
  return typeof userId === "string" && DEMO_USER_ID_SET.has(userId.toLowerCase());
}

export type DemoRoleKey = "institution_admin" | "teacher" | "student";

export const DEMO_ROLE_HOME: Record<DemoRoleKey, "/institution" | "/teacher" | "/student"> = {
  institution_admin: "/institution",
  teacher: "/teacher",
  student: "/student",
};

export const DEMO_ACCOUNTS: Record<
  DemoRoleKey,
  { email: string; password: string; firstName: string; lastName: string; label: string; description: string }
> = {
  institution_admin: {
    email: "demo.admin@studydz.dz",
    password: "Demo@2026",
    firstName: "مدير",
    lastName: "تجريبي",
    label: "مدير مؤسسة",
    description: "إدارة الأقسام والأساتذة والطلاب والجداول والعقود.",
  },
  teacher: {
    email: "demo.teacher@studydz.dz",
    password: "Demo@2026",
    firstName: "أستاذ",
    lastName: "تجريبي",
    label: "أستاذ",
    description: "إنشاء الدروس والاختبارات ومتابعة نتائج الطلاب.",
  },
  student: {
    email: "demo.student@studydz.dz",
    password: "Demo@2026",
    firstName: "طالب",
    lastName: "تجريبي",
    label: "طالب",
    description: "متابعة الدروس واجتياز الاختبارات ومطالعة النتائج.",
  },
};

const DEMO_EMAIL_SET = new Set<string>([
  ...Object.values(DEMO_ACCOUNTS).map((account) => account.email.toLowerCase()),
  DEMO_INSTITUTION_EMAIL.toLowerCase(),
]);

export function isDemoEmail(email: string | null | undefined): boolean {
  return typeof email === "string" && DEMO_EMAIL_SET.has(email.trim().toLowerCase());
}
