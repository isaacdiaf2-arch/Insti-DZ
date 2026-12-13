/**
 * Knowledge Engine: general, institution-independent guidance for education, training and management.
 * It never touches tenant data. Items are guidance, not facts about a specific institution, and never legal text:
 * the reasoning layer labels answers built on them "general_advice".
 */
export type KnowledgeItem = { id: string; topic: string; keywords: readonly string[]; guidance: string };

export const KNOWLEDGE_PACK: readonly KnowledgeItem[] = [
  {
    id: "attendance-followup",
    topic: "متابعة الغياب / suivi des absences / absence follow-up",
    keywords: ["غياب", "حضور", "absence", "absent", "attendance", "تأخر", "retard"],
    guidance:
      "عند ارتفاع الغياب: 1) تحقق من جودة التسجيل أولاً (هل سُجّل الحضور في كل الحصص؟). 2) فرّق بين غياب موزع على الجميع (سبب تنظيمي: توقيت، موسم، مواصلات) وغياب مركّز في فئة صغيرة (سبب فردي). 3) ابدأ بالتواصل والاستفسار قبل أي إجراء انضباطي. 4) حدّد مؤشراً للمتابعة (نسبة الغياب الأسبوعية) وموعد مراجعة.",
  },
  {
    id: "results-analysis",
    topic: "تحليل النتائج / analyse des résultats / results analysis",
    keywords: ["نتائج", "نقط", "معدل", "تقييم", "résultats", "notes", "moyenne", "results", "grades", "average"],
    guidance:
      "قبل تفسير انخفاض المعدل: قارن بنفس نوع التقييم وبنفس الوزن، وانتبه لحجم العينة. افحص صعوبة الاختبار (توزيع الدرجات)، التغطية المنهجية، وتغيّر الأفواج. المتوسط وحده مضلل: انظر إلى الحد الأدنى والأقصى والتوزيع. اقترح تدخلاً بسيطاً قابلاً للقياس (حصة دعم، مراجعة محور) ثم أعد القياس.",
  },
  {
    id: "timetable-quality",
    topic: "جودة الجداول / emploi du temps / timetable quality",
    keywords: ["جدول", "توقيت", "حصة", "قاعة", "emploi", "horaire", "salle", "schedule", "timetable", "room"],
    guidance:
      "معايير جدول جيد: لا تعارض في الأستاذ أو القاعة أو الفوج، توزيع متوازن للمواد الثقيلة، فترات راحة معقولة، وحمل أسبوعي عادل بين الأساتذة. عند اقتراح تغيير: اذكر الحصص المتأثرة ومن يجب إبلاغه، ولا تغيّر شيئاً قبل موافقة المسؤول.",
  },
  {
    id: "teacher-workload",
    topic: "عبء الأساتذة / charge enseignants / teacher workload",
    keywords: ["أستاذ", "اساتذة", "أساتذة", "عبء", "enseignant", "charge", "teacher", "workload"],
    guidance:
      "ادرس توزيع الساعات والأفواج لكل أستاذ مقابل المتوسط، وانتبه للتركّز في أيام معينة. الاختلال الكبير يستدعي مراجعة التوزيع، وليس الحكم على الأفراد. أي تقييم لأداء أستاذ يحتاج مؤشرات متعددة ومراجعة بشرية.",
  },
  {
    id: "data-quality",
    topic: "جودة البيانات / qualité des données / data quality",
    keywords: ["بيانات", "ناقص", "نواقص", "إدخال", "données", "manquant", "data", "missing", "quality"],
    guidance:
      "قبل أي استنتاج: هل البيانات كاملة ومحدّثة؟ نسبة السجلات الفارغة، التواريخ الشاذة، وتسجيلات متأخرة تُضعف الثقة في أي مؤشر. اذكر دائماً حجم العينة وتاريخ آخر تحديث، وخفّض مستوى الثقة عند النقص.",
  },
  {
    id: "reporting-structure",
    topic: "هيكلة التقارير / structure d'un rapport / report structure",
    keywords: ["تقرير", "تقارير", "rapport", "report", "ملخص", "synthèse", "summary"],
    guidance:
      "هيكل تقرير إداري مفيد: خلاصة بسطر واحد، المؤشرات الرئيسية مع الفترة والمصدر، الملاحظات الشاذة، التفسيرات المحتملة (مصنّفة كفرضيات)، التوصيات مرتبة بالأولوية، ثم ما ينقص من بيانات.",
  },
  {
    id: "strategy",
    topic: "التخطيط الاستراتيجي / planification stratégique / strategic planning",
    keywords: ["خطة", "استراتيجية", "تطوير", "هدف", "أهداف", "stratégie", "plan", "objectif", "strategy", "goal", "growth", "نمو"],
    guidance:
      "خطة قصيرة وفعّالة: 3 أهداف على الأكثر لكل فصل، لكل هدف مؤشر قياس وقيمة أساس وقيمة مستهدفة ومسؤول وموعد مراجعة. ابدأ بما يمكن قياسه بالبيانات الموجودة، وأجّل ما يتطلب جمع بيانات جديدة.",
  },
  {
    id: "student-support",
    topic: "دعم الطلاب / soutien aux étudiants / student support",
    keywords: ["طالب", "طلاب", "دعم", "تعثر", "étudiant", "soutien", "student", "support", "struggling"],
    guidance:
      "التعثر الدراسي له أسباب متعددة (منهجية، حضور، ظروف). ابدأ بجمع الصورة (نتائج + حضور) ثم حوار مع الطالب. اقترح خطوات دعم تدريجية. لا قرارات عقابية آلية: القرار دائماً بشري.",
  },
  {
    id: "legal-caution",
    topic: "القوانين واللوائح / réglementation / regulations",
    keywords: ["قانون", "لائحة", "ترخيص", "تنظيم", "loi", "réglementation", "agrément", "law", "regulation", "license"],
    guidance:
      "لا تقدّم نصاً قانونياً أو رقم مادة من الذاكرة. اشرح المبدأ العام، وصرّح بأن التفاصيل الرسمية تُؤخذ من النص المنشور أو الجهة المختصة، واذكر المصدر إن توفّر.",
  },
];

// Arabic definite article / common clitics are stripped so "الغياب" matches the keyword "غياب".
const stem = (w: string) => (w.length > 4 ? w.replace(/^(وال|بال|فال|كال|لل|ال)/, "") : w);
const tokens = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2).map(stem);

export class KnowledgeEngine {
  private pack: readonly KnowledgeItem[];
  constructor(pack: readonly KnowledgeItem[] = KNOWLEDGE_PACK) {
    this.pack = pack;
  }
  /** Keyword retrieval (prefix match so Arabic/French inflections still hit). Returns at most `limit` items. */
  retrieve(query: string, limit = 3): KnowledgeItem[] {
    const q = tokens(query);
    return this.pack
      .map((item) => ({ item, score: item.keywords.reduce((s, k) => s + (q.some((w) => w.startsWith(k.toLowerCase()) || k.toLowerCase().startsWith(w)) ? 1 : 0), 0) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((x) => x.item);
  }
}
