import { z } from "zod";

export const OFFICIAL_VERSION = "IDZ_CONTRACT_V2";

export interface ContractClause {
  number: number;
  title: string;
  text: string;
  note?: string;
}

export interface ContractTemplateData {
  preamble: string;
  clauses: ContractClause[];
  note: string;
}

export const DEFAULT_PREAMBLE =
  'تُبرم هذه الاتفاقية بين الطرف الأول (المؤسسة التعليمية/التكوينية) والطرف الثاني (منصة Insti DZ — مزود الخدمة)، ويُشار إليهما مجتمعين بـ «الطرفين» وكل طرف بمفرده بـ «الطرف».\nحيث يرغب الطرف الأول في الاستفادة من منصة تعليمية رقمية متكاملة بنظام البرمجيات كخدمة (SaaS) تحت اسم Insti DZ، وحيث يرغب الطرف الثاني في تقديم هذه المنصة وفقاً للشروط والأحكام الواردة في هذا العقد، فقد اتفق الطرفان وهما بكامل الأهلية القانونية على إبرام هذا العقد وفقاً لما يلي:';

export const DEFAULT_CLAUSES: ContractClause[] = [
  {
    number: 1,
    title: "موضوع العقد",
    text: 'يهدف هذا العقد إلى تنظيم شروط تقديم واستخدام منصة «Insti DZ» بنظام البرمجيات كخدمة (SaaS) لصالح المؤسسة، بما يشمل جميع الوحدات والوظائف المعتمدة في الباقة المختارة وفقاً لأحكام هذه الاتفاقية.',
  },
  {
    number: 2,
    title: "تعريف الخدمة",
    text: "تشمل الخدمة توفير فضاء رقمي مؤسسي متكامل يتيح إدارة البنية الأكاديمية، الأساتذة والطلاب، الأقسام والجداول الدراسية، الحضور، الدروس، التقييمات والاختبارات، التقارير الدورية، ولوحات المتابعة الإدارية.",
  },
  {
    number: 3,
    title: "مدة العقد",
    text: "تسري مدة هذا العقد اعتباراً من تاريخ التوقيع والاعتماد المحدد في بيانات العقد، وتستمر للمدة المتفق عليها (12 شهراً افتراضياً)، وتنتهي بنهاية اليوم الأخير منها دون تجديد تلقائي إلا بطلب تجديد وموافقة رسمية.",
  },
  {
    number: 4,
    title: "قيمة الاشتراك وطريقة الدفع",
    text: "1. تُحدد قيمة الاشتراك وفق المبلغ السنوي المبيّن في بيانات العقد (9,000.00 دج افتراضياً).\n2. يتم تسديد قيمة الاشتراك مسبقاً عبر الحساب البريدي الجاري (CCP) أو وسيلة الدفع المعتمدة.\n3. تلتزم المؤسسة برفع وصل إثبات الدفع عبر لوحة التحكم للمراجعة.\n4. لا يُعد الدفع مستوفىً لتفعيل الاشتراك إلا بعد التحقق المالي واعتماد الوصل من طرف إدارة المنصة.",
  },
  {
    number: 5,
    title: "التزامات مزود الخدمة",
    text: "1. توفير الخدمة والميزات المتفق عليها بجودة عالية وفق المعايير التقنية المعتمدة.\n2. السعي لضمان توفر المنصة بنسبة تشغيل لا تقل عن 99.9% سنوياً.\n3. حماية بيانات المؤسسة وعزلها تقنياً وعدم مشاركتها مع أي طرف ثالث.\n4. إجراء النسخ الاحتياطي الدوري للبيانات.\n5. تقديم الدعم الفني والمساندة للمؤسسة عبر القنوات الرسمية.",
  },
  {
    number: 6,
    title: "التزامات المؤسسة",
    text: "1. استخدام المنصة للأغراض التعليمية والإدارية المشروعة فقط.\n2. الحفاظ على سرية بيانات الدخول وعدم مشاركتها مع أطراف غير مخولة.\n3. ضمان صحة ودقة البيانات والوثائق المدخلة من قبل مستخدميها.\n4. الالتزام بسياسة الاستخدام المقبول والقوانين المعمول بها.\n5. إشعار مزود الخدمة فوراً بأي خلل تقني أو اشتباه أمني.",
  },
  {
    number: 7,
    title: "الملكية الفكرية",
    text: "تعود جميع حقوق الملكية الفكرية المتعلقة بمنصة Insti DZ وبرمجياتها وتصاميمها ووثائقها حصرياً إلى مزود الخدمة، ولا يكتسب الطرف الأول أي حق ملكية عليها سوى حق الاستخدام المحدود طوال مدة سريان هذا العقد.",
  },
  {
    number: 8,
    title: "سرية المعلومات وحفظ البيانات",
    text: "يلتزم الطرفان بالمحافظة التامة على سرية جميع المعلومات والبيانات المتبادلة أثناء تنفيذ العقد وعدم إفشائها لأي طرف ثالث دون موافقة كتابية مسبقة.\nيتم الاحتفاظ ببيانات المؤسسة لمدة اثني عشر (12) شهراً بعد انتهاء العقد أو إنهائه لتمكين التصدير أو التجديد، ثم تُحذف بعدها بشكل آمن ونهائي.",
    note: "ملاحظة: هذه المدة تتعلق بحفظ البيانات فقط، وليست تمديداً لمدة سريان الاشتراك.",
  },
  {
    number: 9,
    title: "المسؤولية والضمان",
    text: "يبذل مزود الخدمة العناية المهنية المعتادة في تشغيل الخدمة وتأمينها، ولا يتحمل المسؤولية عن الأضرار غير المباشرة أو الأعطال الناتجة عن سوء الاستخدام أو انقطاع شبكة الإنترنت لدى العميل أو ظروف القوة القاهرة.",
  },
  {
    number: 10,
    title: "إنهاء العقد",
    text: "1. يحق لأي طرف طلب إنهاء العقد في حال الإخلال الجسيم من الطرف الآخر وعدم تداركه خلال ثلاثين (30) يوماً من الإشعار الكتابي، أو عند عدم استيفاء مستحقات الاشتراك.\n2. عند الإنهاء أو التعليق، يتوقف النفاذ إلى الخدمات التشغيلية مع حفظ البيانات وفق المادة (8).",
  },
  {
    number: 11,
    title: "القوة القاهرة",
    text: "لا يتحمل أي من الطرفين المسؤولية عن التأخر أو عدم التنفيذ الناجم عن ظروف قاهرة خارجة عن إرادته المعقولة، كالكوارث الطبيعية أو الاضطرابات العامة أو القرارات التنظيمية والسيادية الملزمة.",
  },
  {
    number: 12,
    title: "القانون الواجب التطبيق وتسوية النزاعات",
    text: "1. يخضع هذا العقد ويفسّر وفق أحكام القانون الجزائري المعمول به.\n2. في حال نشوء أي نزاع يتصل بتفسير أو تنفيذ هذا العقد وتعذّر حله ودياً خلال 15 يوماً، يُعرض على الجهات القضائية المختصة إقليمياً.",
  },
  {
    number: 13,
    title: "أحكام ختامية",
    text: "1. يشكّل هذا العقد بكافة بياناته وبنوده الاتفاق الكامل بين الطرفين ويلغي أي تفاهمات سابقة.\n2. لا يُعد أي تعديل نافذاً إلا بموجب ملحق كتابي أو نسخة عقد مصححة موقعة ومعتمدة من الطرفين.\n3. حُرر هذا العقد إلكترونياً وموثقاً بالتوقيع الرقمي وبصمة التحقق SHA-256، وتكون للنسخة المعتمدة الحجية الكاملة للطرفين.",
  },
];

export const OFFICIAL_NOTE =
  "ملاحظة: أي تعديل أو إضافة على هذا العقد لا يكون نافذاً إلا بعد اعتماده وتوقيعه إلكترونياً من الطرفين.";

export const PREAMBLE = DEFAULT_PREAMBLE;
export const OFFICIAL_CLAUSES = DEFAULT_CLAUSES;

export const DEFAULT_CONTRACT_TEMPLATE: ContractTemplateData = {
  preamble: DEFAULT_PREAMBLE,
  clauses: DEFAULT_CLAUSES,
  note: OFFICIAL_NOTE,
};

export const CONSENT_DECLARATION_TEXT =
  "أقر بأنني قرأت جميع بنود عقد الاشتراك، وفهمت محتواه، وأوافق على الالتزامات والشروط الواردة فيه.";

const field = z.string().trim().min(1, "هذا الحقل مطلوب").max(250);
const optionalField = z.string().trim().max(250).optional().default("");
const validDateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "تاريخ غير صالح")
  .refine((s) => {
    const date = new Date(`${s}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === s;
  }, "تاريخ غير صالح");

/**
 * Schema enforcing baseline required legal/contractual fields plus optional extended metadata.
 * Kept strict to reject unexpected fields like `legal_text`.
 */
export const contractFieldsSchema = z
  .object({
    institution_name: field,
    legal_form: field,
    address: field,
    institution_nif: field,
    commercial_register: field,
    manager_name: field,
    manager_capacity: field,
    contract_date: validDateString,
    signing_place: field,
    // Extended contract metadata & Party 1 fields
    start_date: validDateString.optional(),
    end_date: validDateString.optional(),
    duration_months: z.coerce.number().int().min(1).max(60).optional(),
    subscription_type: z.string().trim().max(150).optional(),
    annual_amount: z.coerce.number().min(0).max(10_000_000).optional(),
    payment_method: z.string().trim().max(150).optional(),
    contract_notes: z.string().trim().max(1500).optional(),
    institution_type: z.string().trim().max(120).optional(),
    accreditation_number: z.string().trim().max(120).optional(),
    wilaya: z.string().trim().max(120).optional(),
    commune: z.string().trim().max(120).optional(),
    country: z.string().trim().max(120).optional(),
    manager_phone: z.string().trim().max(60).optional(),
    manager_email: z.string().trim().max(180).optional(),
    manager_id_number: z.string().trim().max(120).optional(),
  })
  .strict();

/**
 * Full creation/submission schema requiring all extended institutional and subscription fields.
 */
export const extendedContractFieldsSchema = z
  .object({
    institution_name: field,
    institution_type: field,
    legal_form: field,
    accreditation_number: optionalField,
    address: field,
    wilaya: field,
    commune: field,
    country: field,
    institution_nif: field,
    commercial_register: field,
    manager_name: field,
    manager_capacity: field,
    manager_phone: field,
    manager_email: z.string().trim().email("البريد الإلكتروني غير صالح").max(180),
    manager_id_number: field,
    contract_date: validDateString,
    start_date: validDateString,
    end_date: validDateString,
    duration_months: z.coerce.number().int().min(1, "المدة غير صالحة").max(60),
    subscription_type: field,
    annual_amount: z.coerce.number().positive("قيمة الاشتراك غير صالحة").max(10_000_000),
    payment_method: field,
    signing_place: field,
    contract_notes: z.string().trim().max(1500).optional().default(""),
  })
  .strict()
  .refine((val) => val.end_date >= val.start_date, {
    message: "تاريخ نهاية الاشتراك يجب أن يكون بعد تاريخ البداية.",
    path: ["end_date"],
  });

export type ContractFields = z.infer<typeof contractFieldsSchema>;
export type ExtendedContractFields = z.infer<typeof extendedContractFieldsSchema>;

export const FIELD_LABELS: Record<
  | "institution_name"
  | "legal_form"
  | "address"
  | "institution_nif"
  | "commercial_register"
  | "manager_name"
  | "manager_capacity"
  | "contract_date"
  | "signing_place",
  string
> = {
  institution_name: "الاسم أو التسمية الاجتماعية",
  legal_form: "الشكل القانوني",
  address: "العنوان",
  institution_nif: "رقم التعريف الجبائي (NIF)",
  commercial_register: "رقم السجل التجاري",
  manager_name: "ممثلة قانوناً بالسيد(ة)",
  manager_capacity: "بصفته(ا)",
  contract_date: "تاريخ العقد",
  signing_place: "مكان التوقيع",
};

export const PROGRESS_REQUIRED_KEYS: (keyof ExtendedContractFields)[] = [
  "contract_date",
  "signing_place",
  "start_date",
  "end_date",
  "subscription_type",
  "payment_method",
  "institution_name",
  "institution_type",
  "legal_form",
  "address",
  "wilaya",
  "commune",
  "institution_nif",
  "commercial_register",
  "manager_name",
  "manager_capacity",
  "manager_phone",
  "manager_email",
  "manager_id_number",
];

export function computeContractProgress(fields: Partial<ExtendedContractFields> | null | undefined) {
  const total = PROGRESS_REQUIRED_KEYS.length;
  if (!fields) return { completed: 0, total, percent: 0 };
  let completed = 0;
  for (const key of PROGRESS_REQUIRED_KEYS) {
    const v = fields[key];
    if (typeof v === "string" ? v.trim().length > 0 : v !== undefined && v !== null) {
      completed++;
    }
  }
  return {
    completed,
    total,
    percent: Math.round((completed / total) * 100),
  };
}

export const contractClauseSchema = z.object({
  number: z.coerce.number().int().min(1).max(50),
  title: z.string().trim().min(2).max(200),
  text: z.string().trim().min(5).max(4000),
  note: z.string().trim().max(500).optional(),
});

export const contractTemplateSchema = z.object({
  preamble: z.string().trim().min(10).max(5000),
  clauses: z.array(contractClauseSchema).min(1).max(30),
  note: z.string().trim().min(3).max(1000),
});

export const providerSchema = z
  .object({
    trade_name: z.string().trim().min(1).max(120).optional().default("Insti DZ"),
    activity: z
      .string()
      .trim()
      .min(1)
      .max(250)
      .optional()
      .default("تطوير وتقديم حلول برمجية ومنصات تعليمية رقمية"),
    address: z.string().trim().max(250).optional().default("الجزائر"),
    phone: z.string().trim().max(60).optional().default(""),
    email: z.string().trim().max(180).optional().default(""),
    nin: field,
    nif: field,
    commercial_register: z.string().trim().max(120).optional().default(""),
    signer_name: field,
    signer_capacity: field,
    template: contractTemplateSchema.optional(),
  })
  .strict();

export type ProviderDetails = z.infer<typeof providerSchema>;

export const signatureSchema = z
  .object({
    id: z.string().uuid(),
    signature: z
      .string()
      .regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/)
      .max(500_000),
    consent: z.literal(true),
    password: z.string().min(1).max(128),
    expected_hash: z.string().regex(/^[a-f0-9]{64}$/),
    signer_name: z.string().trim().min(1).max(180).optional(),
    signer_capacity: z.string().trim().min(1).max(180).optional(),
    signed_date: validDateString.optional(),
  })
  .strict();

export type OfficialContractState =
  | "draft"
  | "awaiting_consent"
  | "awaiting_institution_signature"
  | "awaiting_platform_review"
  | "awaiting_platform"
  | "awaiting_platform_signature"
  | "awaiting_final_approval"
  | "approved"
  | "final"
  | "active"
  | "suspended"
  | "returned"
  | "rejected"
  | "expired"
  | "cancelled";

export const CONTRACT_STATE_META: Record<
  string,
  { label: string; tone: "neutral" | "info" | "warning" | "success" | "danger"; step: number }
> = {
  draft: { label: "مسودة — تعبئة البيانات", tone: "neutral", step: 1 },
  awaiting_consent: { label: "بانتظار موافقة المؤسسة", tone: "info", step: 2 },
  awaiting_institution_signature: { label: "بانتظار توقيع المؤسسة", tone: "warning", step: 2 },
  awaiting_platform_review: { label: "قيد مراجعة إدارة المنصة", tone: "info", step: 3 },
  awaiting_platform: { label: "قيد مراجعة وتوقيع المنصة", tone: "info", step: 3 },
  awaiting_platform_signature: { label: "بانتظار توقيع المنصة", tone: "warning", step: 4 },
  awaiting_final_approval: { label: "بانتظار الاعتماد النهائي", tone: "info", step: 4 },
  approved: { label: "معتمد (بانتظار التفعيل المالي)", tone: "success", step: 5 },
  final: { label: "معتمد وموقّع نهائياً", tone: "success", step: 5 },
  active: { label: "ساري المفعول (نشط)", tone: "success", step: 5 },
  suspended: { label: "موقوف مؤقتاً", tone: "warning", step: 5 },
  returned: { label: "معاد للتعديل", tone: "warning", step: 1 },
  rejected: { label: "مرفوض", tone: "danger", step: 3 },
  expired: { label: "منتهي الصلاحية", tone: "danger", step: 5 },
  cancelled: { label: "ملغى", tone: "neutral", step: 5 },
};

export const RECORD_LABELS: Record<string, string> = Object.fromEntries(
  Object.entries(CONTRACT_STATE_META).map(([k, v]) => [k, v.label]),
);

export const WORKFLOW_STEPS = [
  { key: 1, title: "بيانات العقد والأطراف", desc: "إدخال ومراجعة المعلومات" },
  { key: 2, title: "الموافقة وتوقيع المؤسسة", desc: "الإقرار والتوقيع الأول" },
  { key: 3, title: "مراجعة إدارة المنصة", desc: "التدقيق والتحقق الإداري" },
  { key: 4, title: "توقيع المنصة والاعتماد", desc: "التوقيع الثاني والإصدار" },
  { key: 5, title: "السريان والتفعيل", desc: "العقد الرسمي الموثق" },
] as const;

export function serializeContractLegalText(template: ContractTemplateData): string {
  return JSON.stringify({
    preamble: template.preamble,
    clauses: template.clauses,
    note: template.note,
  });
}

export function parseContractLegalText(legalText: string | null | undefined): ContractTemplateData {
  if (!legalText) return DEFAULT_CONTRACT_TEMPLATE;
  try {
    const parsed = JSON.parse(legalText);
    const res = contractTemplateSchema.safeParse(parsed);
    if (res.success) return res.data;
  } catch {
    // Legacy plain-text format fallback
  }
  return DEFAULT_CONTRACT_TEMPLATE;
}

export function isProviderReadyForSigning(provider: Partial<ProviderDetails> | null | undefined): boolean {
  if (!provider) return false;
  return Boolean(
    provider.nin?.trim() &&
      provider.nif?.trim() &&
      provider.signer_name?.trim() &&
      provider.signer_capacity?.trim(),
  );
}

export function isContractSignedOrFinal(state: string): boolean {
  return ["approved", "final", "active", "suspended", "expired"].includes(state);
}

export function isContractOpenState(state: string): boolean {
  return [
    "draft",
    "awaiting_consent",
    "awaiting_institution_signature",
    "awaiting_platform",
    "awaiting_platform_review",
    "awaiting_platform_signature",
    "awaiting_final_approval",
  ].includes(state);
}

export function daysUntilDate(dateStr: string | null | undefined): number | null {
  if (!dateStr) return null;
  const target = new Date(`${dateStr}T00:00:00Z`).getTime();
  if (!Number.isFinite(target)) return null;
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.ceil((target - todayUtc) / 86_400_000);
}

export function isExpiringSoon(fields: Partial<ExtendedContractFields> | null | undefined, state?: string): boolean {
  if (state && !["approved", "final", "active"].includes(state)) return false;
  const d = daysUntilDate(fields?.end_date);
  return d !== null && d >= 0 && d <= 30;
}

export function addMonthsIso(startDate: string, months: number): string {
  const dt = new Date(`${startDate}T00:00:00Z`);
  if (!Number.isFinite(dt.getTime())) return startDate;
  dt.setUTCMonth(dt.getUTCMonth() + months);
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

export function generateVerificationCode(contractNumber: string, contentHash: string): string {
  const suffix = contentHash.slice(0, 8).toUpperCase();
  return `VRF-${contractNumber}-${suffix}`;
}

export type PlatformFilterKey =
  | "all"
  | "new"
  | "review"
  | "awaiting_signature"
  | "awaiting_approval"
  | "approved"
  | "returned_rejected"
  | "expired"
  | "expiring_soon";

export function matchesPlatformFilter(
  c: { state: string; fields?: Partial<ExtendedContractFields> | null },
  filter: PlatformFilterKey,
): boolean {
  switch (filter) {
    case "all":
      return true;
    case "new":
      return c.state === "draft" || c.state === "awaiting_consent";
    case "review":
      return c.state === "awaiting_platform_review" || c.state === "awaiting_platform";
    case "awaiting_signature":
      return c.state === "awaiting_institution_signature" || c.state === "awaiting_platform_signature";
    case "awaiting_approval":
      return c.state === "awaiting_final_approval";
    case "approved":
      return c.state === "approved" || c.state === "final" || c.state === "active";
    case "returned_rejected":
      return c.state === "returned" || c.state === "rejected" || c.state === "cancelled" || c.state === "suspended";
    case "expired":
      return c.state === "expired";
    case "expiring_soon":
      return isExpiringSoon(c.fields, c.state);
    default:
      return true;
  }
}