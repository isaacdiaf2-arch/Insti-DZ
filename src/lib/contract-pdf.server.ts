import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import arabicReshaper from "arabic-persian-reshaper";
import bidiFactory from "bidi-js";
import QRCode from "qrcode";

const ArabicShaper = (arabicReshaper as any).ArabicShaper ?? arabicReshaper;
import {
  CONSENT_DECLARATION_TEXT,
  generateVerificationCode,
  parseContractLegalText,
  type ExtendedContractFields,
  type ProviderDetails,
} from "./official-contract.shared";

export type SigningEvidence = {
  actor_id: string;
  name: string;
  email: string;
  role: string;
  capacity?: string;
  signed_date?: string;
  consent: true;
  signed_at: string;
  consented_at?: string;
  content_hash: string;
  signature: string;
  authentication: string;
  verification_code?: string;
};

export interface PdfContractInput {
  id: string;
  number: string;
  version?: string;
  fields: unknown;
  provider: unknown;
  legal_text: string;
  content_hash: string;
  institution_evidence: unknown;
  platform_evidence?: unknown;
}

async function readAssetWithFallback(paths: string[]): Promise<Uint8Array | null> {
  for (const candidate of paths) {
    try {
      const buf = await readFile(candidate);
      return new Uint8Array(buf);
    } catch {
      // Try next candidate
    }
  }
  return null;
}

async function loadPdfAssets() {
  const cwd = process.cwd();
  const [fontRegular, fontBold, logoPng] = await Promise.all([
    readAssetWithFallback([
      path.resolve(cwd, "src/assets/contracts/dejavu-sans.ttf"),
      "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ]),
    readAssetWithFallback([
      path.resolve(cwd, "src/assets/contracts/dejavu-sans-bold.ttf"),
      "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ]),
    readAssetWithFallback([path.resolve(cwd, "public/insti-dz-logo.png")]),
  ]);

  if (!fontRegular) {
    throw new Error("تعذر تحميل خط PDF العربي الأساسي من الخادم.");
  }

  return {
    fontRegular,
    fontBold: fontBold ?? fontRegular,
    logoPng,
  };
}

export async function buildContractPdf(
  record: PdfContractInput,
  platform: SigningEvidence,
  origin?: string,
) {
  const assets = await loadPdfAssets();
  const verificationCode =
    platform.verification_code || generateVerificationCode(record.number, record.content_hash);
  const verifyPayload = JSON.stringify({
    platform: "Insti DZ",
    contract: record.number,
    code: verificationCode,
    sha256: record.content_hash,
    signed_at: platform.signed_at,
    origin: origin || undefined,
  });
  const qrBuffer = await QRCode.toBuffer(verifyPayload, {
    width: 180,
    margin: 1,
    errorCorrectionLevel: "M",
    color: { dark: "#111814", light: "#FFFFFF" },
  });

  return renderContractPdf(record, platform, assets.fontRegular, assets.fontBold, {
    logoPng: assets.logoPng,
    qrPng: new Uint8Array(qrBuffer),
    verificationCode,
  });
}

function registerSafeFontkit(doc: PDFDocument) {
  doc.registerFontkit({
    create: (bytes: Uint8Array) => {
      const parsed = fontkit.create(bytes);
      return new Proxy(parsed, {
        get(target, key) {
          if (key === "layout") {
            return (text: string) =>
              Reflect.apply(target.layout, target, [text, [], "latn", "ARA", "ltr"]);
          }
          const value = Reflect.get(target, key);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    },
  });
}

function sanitizeText(raw: string): string {
  return String(raw ?? "")
    .replace(/[\r\t]/g, " ")
    .replace(/[«»]/g, '"')
    .replace(/[—–]/g, "-")
    .replace(/[^\u0020-\u007E\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF\u00A0\n]/g, " ")
    .trim();
}

export async function renderContractPdf(
  record: PdfContractInput,
  platform: SigningEvidence,
  fontBytes: Uint8Array,
  fontBoldBytes?: Uint8Array,
  extras?: {
    logoPng?: Uint8Array | null;
    qrPng?: Uint8Array | null;
    verificationCode?: string;
  },
) {
  const doc = await PDFDocument.create();
  registerSafeFontkit(doc);

  const verificationCode =
    extras?.verificationCode ||
    platform.verification_code ||
    generateVerificationCode(record.number, record.content_hash);

  doc.setTitle(`Insti DZ Contract - ${record.number}`);
  doc.setAuthor("Insti DZ Platform");
  doc.setSubject(`Institutional SaaS Subscription Contract ${record.number}`);
  doc.setCreationDate(new Date(platform.signed_at || Date.now()));

  const arRegular = await doc.embedFont(fontBytes, { subset: false });
  const arBold = fontBoldBytes ? await doc.embedFont(fontBoldBytes, { subset: false }) : arRegular;
  const latinRegular = await doc.embedFont(StandardFonts.Helvetica);
  const latinBold = await doc.embedFont(StandardFonts.HelveticaBold);

  let logoImage: PDFImage | null = null;
  if (extras?.logoPng) {
    try {
      logoImage = await doc.embedPng(extras.logoPng);
    } catch {
      logoImage = null;
    }
  }

  let qrImage: PDFImage | null = null;
  if (extras?.qrPng) {
    try {
      qrImage = await doc.embedPng(extras.qrPng);
    } catch {
      qrImage = null;
    }
  }

  const bidi = bidiFactory();
  const visual = (s: string) => {
    const clean = sanitizeText(s);
    if (!clean) return "";
    const shaped = ArabicShaper.convertArabic(clean);
    return bidi.getReorderedString(shaped, bidi.getEmbeddingLevels(shaped, "rtl"));
  };
  const splitRuns = (s: string) =>
    s.match(
      /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]+|[^\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]+/g,
    ) ?? [];
  const hasArabic = (s: string) => /[\u0600-\u06ff\ufb50-\ufdff\ufe70-\ufeff]/.test(s);
  const pickFont = (run: string, bold: boolean): PDFFont =>
    hasArabic(run) ? (bold ? arBold : arRegular) : bold ? latinBold : latinRegular;
  const measureVisual = (vis: string, size: number, bold: boolean) =>
    splitRuns(vis).reduce((sum, run) => {
      try {
        return sum + pickFont(run, bold).widthOfTextAtSize(run, size);
      } catch {
        return sum + run.length * size * 0.5;
      }
    }, 0);

  const PAGE_W = 595.28;
  const PAGE_H = 841.89;
  const MARGIN_X = 44;
  const RIGHT_X = PAGE_W - MARGIN_X;
  const CONTENT_W = PAGE_W - MARGIN_X * 2;
  const BOTTOM_Y = 56;

  const brandGreen = rgb(0.06, 0.42, 0.31); // #0F6B4E
  const inkDark = rgb(0.1, 0.12, 0.11);
  const inkMuted = rgb(0.38, 0.42, 0.4);
  const borderLight = rgb(0.86, 0.88, 0.86);
  const bgSoft = rgb(0.965, 0.97, 0.96);

  const pages: PDFPage[] = [];
  let page: PDFPage = doc.addPage([PAGE_W, PAGE_H]);
  pages.push(page);
  let y = PAGE_H - 42;

  const newPage = () => {
    page = doc.addPage([PAGE_W, PAGE_H]);
    pages.push(page);
    y = PAGE_H - 48;
  };

  const ensureSpace = (needed: number) => {
    if (y - needed < BOTTOM_Y) {
      newPage();
    }
  };

  const drawRtlLine = (
    raw: string,
    opts: {
      size?: number;
      bold?: boolean;
      color?: ReturnType<typeof rgb>;
      rightX?: number;
      maxWidth?: number;
      lineGap?: number;
    } = {},
  ) => {
    const size = opts.size ?? 10;
    const bold = opts.bold ?? false;
    const color = opts.color ?? inkDark;
    const rightX = opts.rightX ?? RIGHT_X;
    const maxWidth = opts.maxWidth ?? CONTENT_W;
    const lineGap = opts.lineGap ?? size + 6;

    const paragraphs = sanitizeText(raw).split("\n");
    for (const para of paragraphs) {
      if (!para.trim()) {
        y -= Math.round(lineGap * 0.5);
        continue;
      }
      const words = para.split(/\s+/);
      let pending = "";
      const flush = (lineText: string) => {
        ensureSpace(lineGap + 4);
        const vis = visual(lineText);
        const totalW = measureVisual(vis, size, bold);
        let cursorX = rightX - totalW;
        for (const run of splitRuns(vis)) {
          const f = pickFont(run, bold);
          page.drawText(run, { x: cursorX, y, size, font: f, color });
          cursorX += f.widthOfTextAtSize(run, size);
        }
        y -= lineGap;
      };

      for (const word of words) {
        const next = pending ? `${pending} ${word}` : word;
        if (measureVisual(visual(next), size, bold) > maxWidth && pending) {
          flush(pending);
          pending = word;
        } else {
          pending = next;
        }
      }
      if (pending) flush(pending);
    }
  };

  const drawLtrLine = (
    text: string,
    opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; x?: number; alignRight?: boolean } = {},
  ) => {
    const size = opts.size ?? 9;
    const bold = opts.bold ?? false;
    const font = bold ? latinBold : latinRegular;
    const clean = sanitizeText(text);
    const width = font.widthOfTextAtSize(clean, size);
    const x = opts.alignRight ? RIGHT_X - width : (opts.x ?? MARGIN_X);
    ensureSpace(size + 8);
    page.drawText(clean, { x, y, size, font, color: opts.color ?? inkDark });
    y -= size + 6;
  };

  const drawSectionHeading = (title: string) => {
    ensureSpace(34);
    y -= 4;
    page.drawRectangle({
      x: MARGIN_X,
      y: y - 5,
      width: CONTENT_W,
      height: 22,
      color: bgSoft,
      borderColor: borderLight,
      borderWidth: 0.6,
    });
    page.drawRectangle({
      x: RIGHT_X - 4,
      y: y - 5,
      width: 4,
      height: 22,
      color: brandGreen,
    });
    const vis = visual(title);
    const w = measureVisual(vis, 11.5, true);
    let cx = RIGHT_X - 12 - w;
    for (const run of splitRuns(vis)) {
      const f = pickFont(run, true);
      page.drawText(run, { x: cx, y: y + 2, size: 11.5, font: f, color: brandGreen });
      cx += f.widthOfTextAtSize(run, 11.5);
    }
    y -= 24;
  };

  const drawKeyValueRow = (label: string, value: string) => {
    ensureSpace(20);
    const cleanVal = sanitizeText(value || "-");
    const visLabel = visual(`${label}:`);
    const labelW = measureVisual(visLabel, 9.5, true);
    let lx = RIGHT_X - labelW;
    for (const run of splitRuns(visLabel)) {
      const f = pickFont(run, true);
      page.drawText(run, { x: lx, y, size: 9.5, font: f, color: inkMuted });
      lx += f.widthOfTextAtSize(run, 9.5);
    }

    const valRight = RIGHT_X - Math.max(labelW + 10, 155);
    const valMaxW = valRight - MARGIN_X;
    if (/^[\x20-\x7E]+$/.test(cleanVal) && cleanVal.length < 60) {
      const w = latinRegular.widthOfTextAtSize(cleanVal, 9.5);
      page.drawText(cleanVal, {
        x: Math.max(MARGIN_X, valRight - w),
        y,
        size: 9.5,
        font: latinRegular,
        color: inkDark,
      });
      y -= 16;
    } else {
      drawRtlLine(cleanVal, { size: 9.5, rightX: valRight, maxWidth: valMaxW, lineGap: 15 });
    }
  };

  // --- Header Banner ---
  page.drawRectangle({
    x: MARGIN_X,
    y: PAGE_H - 96,
    width: CONTENT_W,
    height: 62,
    color: bgSoft,
    borderColor: borderLight,
    borderWidth: 0.8,
  });
  if (logoImage) {
    const logoDims = logoImage.scaleToFit(42, 42);
    page.drawImage(logoImage, {
      x: RIGHT_X - 10 - logoDims.width,
      y: PAGE_H - 86,
      width: logoDims.width,
      height: logoDims.height,
    });
  }
  const titleVis = visual("عقد اشتراك مؤسسي في منصة Insti DZ");
  const titleW = measureVisual(titleVis, 15, true);
  let tx = RIGHT_X - (logoImage ? 62 : 14) - titleW;
  for (const run of splitRuns(titleVis)) {
    const f = pickFont(run, true);
    page.drawText(run, { x: tx, y: PAGE_H - 60, size: 15, font: f, color: inkDark });
    tx += f.widthOfTextAtSize(run, 15);
  }
  const subVis = visual("وثيقة تعاقدية رقمية رسمية موثّقة بالتوقيع الإلكتروني وبصمة SHA-256");
  const subW = measureVisual(subVis, 8.5, false);
  let sx = RIGHT_X - (logoImage ? 62 : 14) - subW;
  for (const run of splitRuns(subVis)) {
    const f = pickFont(run, false);
    page.drawText(run, { x: sx, y: PAGE_H - 76, size: 8.5, font: f, color: inkMuted });
    sx += f.widthOfTextAtSize(run, 8.5);
  }
  page.drawText(sanitizeText(record.number), {
    x: MARGIN_X + 12,
    y: PAGE_H - 60,
    size: 10.5,
    font: latinBold,
    color: brandGreen,
  });
  page.drawText(sanitizeText(verificationCode), {
    x: MARGIN_X + 12,
    y: PAGE_H - 74,
    size: 7.5,
    font: latinRegular,
    color: inkMuted,
  });

  y = PAGE_H - 114;

  const fields = (record.fields ?? {}) as Partial<ExtendedContractFields>;
  const provider = (record.provider ?? {}) as Partial<ProviderDetails>;
  const instEvidence = record.institution_evidence as SigningEvidence | null;

  // --- Section 1: Contract Details ---
  drawSectionHeading("أولاً: بيانات العقد والاشتراك");
  drawKeyValueRow("رقم العقد الرسمي", record.number);
  drawKeyValueRow("تاريخ إبرام العقد", fields.contract_date || "-");
  drawKeyValueRow("مكان التوقيع", fields.signing_place || "-");
  drawKeyValueRow("تاريخ بداية الاشتراك", fields.start_date || fields.contract_date || "-");
  drawKeyValueRow("تاريخ نهاية الاشتراك", fields.end_date || "-");
  drawKeyValueRow("مدة الاشتراك", `${fields.duration_months ?? 12} شهراً`);
  drawKeyValueRow("نوع الباقة / الاشتراك", fields.subscription_type || "الباقة المؤسسية الشاملة (SaaS)");
  drawKeyValueRow(
    "قيمة الاشتراك السنوي",
    `${Number(fields.annual_amount ?? 9000).toLocaleString("en-US")} دج`,
  );
  drawKeyValueRow("طريقة الدفع المعتمدة", fields.payment_method || "الحساب البريدي الجاري (CCP)");
  if (fields.contract_notes?.trim()) {
    drawKeyValueRow("ملاحظات إضافية", fields.contract_notes);
  }

  // --- Section 2: Parties ---
  drawSectionHeading("ثانياً: أطراف العقد");
  drawRtlLine("الطرف الأول: المؤسسة التعليمية / التكوينية (العميل)", { size: 10.5, bold: true, color: brandGreen });
  drawKeyValueRow("الاسم أو التسمية الاجتماعية", fields.institution_name || "-");
  drawKeyValueRow("نوع المؤسسة", fields.institution_type || "-");
  drawKeyValueRow("الشكل القانوني", fields.legal_form || "-");
  if (fields.accreditation_number) {
    drawKeyValueRow("رقم الاعتماد", fields.accreditation_number);
  }
  drawKeyValueRow("العنوان", fields.address || "-");
  drawKeyValueRow(
    "الولاية والبلدية والدولة",
    [fields.wilaya, fields.commune, fields.country || "الجزائر"].filter(Boolean).join(" / "),
  );
  drawKeyValueRow("رقم التعريف الجبائي (NIF)", fields.institution_nif || "-");
  drawKeyValueRow("رقم السجل التجاري", fields.commercial_register || "-");
  drawKeyValueRow("الممثل القانوني", fields.manager_name || "-");
  drawKeyValueRow("الصفة القانونية", fields.manager_capacity || "-");
  if (fields.manager_id_number) {
    drawKeyValueRow("رقم الهوية / المرجع القانوني", fields.manager_id_number);
  }
  if (fields.manager_phone || fields.manager_email) {
    drawKeyValueRow(
      "بيانات التواصل",
      [fields.manager_phone, fields.manager_email].filter(Boolean).join(" | "),
    );
  }

  y -= 6;
  drawRtlLine("الطرف الثاني: مزود الخدمة — منصة Insti DZ", { size: 10.5, bold: true, color: brandGreen });
  drawKeyValueRow("الاسم التجاري", provider.trade_name || "Insti DZ");
  drawKeyValueRow("النشاط", provider.activity || "تطوير وتقديم حلول برمجية ومنصات تعليمية رقمية");
  drawKeyValueRow("الممثل القانوني", provider.signer_name || "-");
  drawKeyValueRow("الصفة", provider.signer_capacity || "-");
  drawKeyValueRow("العنوان", provider.address || "الجزائر");
  if (provider.phone || provider.email) {
    drawKeyValueRow("التواصل الرسمي", [provider.phone, provider.email].filter(Boolean).join(" | "));
  }
  drawKeyValueRow("رقم التعريف الوطني (NIN)", provider.nin || "-");
  drawKeyValueRow("رقم التعريف الجبائي (NIF)", provider.nif || "-");
  if (provider.commercial_register) {
    drawKeyValueRow("رقم السجل التجاري", provider.commercial_register);
  }

  // --- Section 3: Preamble & 13 Clauses ---
  const template = parseContractLegalText(record.legal_text);
  drawSectionHeading("ثالثاً: التمهيد وبنود العقد");
  drawRtlLine(template.preamble, { size: 9.5, lineGap: 15 });
  y -= 4;

  for (const clause of template.clauses) {
    ensureSpace(48);
    drawRtlLine(`المادة ${clause.number}: ${clause.title}`, {
      size: 10,
      bold: true,
      color: brandGreen,
      lineGap: 15,
    });
    drawRtlLine(clause.text, { size: 9.3, lineGap: 14.5 });
    if (clause.note) {
      drawRtlLine(clause.note, { size: 8.8, color: inkMuted, lineGap: 13 });
    }
    y -= 3;
  }

  drawRtlLine(template.note, { size: 9, bold: true, color: inkMuted, lineGap: 14 });

  // --- Section 4: Consent & Integrity ---
  drawSectionHeading("رابعاً: الإقرار والموافقة الصريحة");
  drawRtlLine(CONSENT_DECLARATION_TEXT, { size: 9.5, bold: true });
  if (instEvidence?.consented_at || instEvidence?.signed_at) {
    drawRtlLine(
      `تم تسجيل الموافقة الإلكترونية الموثقة من ممثل المؤسسة بتاريخ: ${instEvidence.consented_at || instEvidence.signed_at}`,
      { size: 9, color: inkMuted },
    );
  }
  drawLtrLine(`Content SHA-256: ${record.content_hash}`, { size: 7.8, color: inkMuted, alignRight: true });

  // --- Section 5: Dual Electronic Signatures ---
  ensureSpace(220);
  drawSectionHeading("خامساً: التوقيعان الإلكترونيان واعتماد العقد");

  const sigTopY = y;
  const boxGap = 14;
  const boxW = (CONTENT_W - boxGap) / 2;
  const boxH = 148;

  const drawSignatureBox = async (
    boxX: number,
    heading: string,
    evidence: SigningEvidence | null,
  ) => {
    page.drawRectangle({
      x: boxX,
      y: sigTopY - boxH,
      width: boxW,
      height: boxH,
      color: bgSoft,
      borderColor: borderLight,
      borderWidth: 0.8,
    });

    const hVis = visual(heading);
    const hw = measureVisual(hVis, 10, true);
    let hx = boxX + boxW - 10 - hw;
    for (const run of splitRuns(hVis)) {
      const f = pickFont(run, true);
      page.drawText(run, { x: hx, y: sigTopY - 18, size: 10, font: f, color: brandGreen });
      hx += f.widthOfTextAtSize(run, 10);
    }

    if (evidence) {
      const infoLines = [
        `الاسم: ${evidence.name}`,
        `الصفة: ${evidence.capacity || (evidence.role === "platform_admin" ? "مدير المنصة" : "مدير المؤسسة")}`,
        `التاريخ: ${evidence.signed_date || evidence.signed_at.slice(0, 10)}`,
      ];
      let ly = sigTopY - 34;
      for (const il of infoLines) {
        const iv = visual(il);
        const iw = measureVisual(iv, 8.5, false);
        let ix = boxX + boxW - 10 - iw;
        for (const run of splitRuns(iv)) {
          const f = pickFont(run, false);
          page.drawText(run, { x: ix, y: ly, size: 8.5, font: f, color: inkDark });
          ix += f.widthOfTextAtSize(run, 8.5);
        }
        ly -= 13;
      }

      if (evidence.signature) {
        try {
          const png = await doc.embedPng(evidence.signature);
          const dims = png.scaleToFit(boxW - 28, 52);
          page.drawImage(png, {
            x: boxX + (boxW - dims.width) / 2,
            y: sigTopY - 128,
            width: dims.width,
            height: dims.height,
          });
        } catch {
          // Skip invalid png safely
        }
      }

      page.drawText(sanitizeText(`${evidence.signed_at} (UTC)`), {
        x: boxX + 10,
        y: sigTopY - 141,
        size: 7,
        font: latinRegular,
        color: inkMuted,
      });
    }
  };

  // Party 1 on right in RTL, Party 2 on left in RTL
  await drawSignatureBox(MARGIN_X + boxW + boxGap, "إمضاء الطرف الأول (المؤسسة)", instEvidence);
  await drawSignatureBox(MARGIN_X, "إمضاء الطرف الثاني (منصة Insti DZ)", platform);

  y = sigTopY - boxH - 18;

  // --- Section 6: Verification QR Stamp ---
  ensureSpace(105);
  page.drawRectangle({
    x: MARGIN_X,
    y: y - 82,
    width: CONTENT_W,
    height: 82,
    color: rgb(1, 1, 1),
    borderColor: brandGreen,
    borderWidth: 0.8,
  });

  if (qrImage) {
    page.drawImage(qrImage, {
      x: MARGIN_X + 10,
      y: y - 74,
      width: 66,
      height: 66,
    });
  }

  const stampTitle = visual("التحقق الرقمي من صحة الوثيقة (Verification Stamp)");
  const stampW = measureVisual(stampTitle, 10, true);
  let stx = RIGHT_X - 12 - stampW;
  for (const run of splitRuns(stampTitle)) {
    const f = pickFont(run, true);
    page.drawText(run, { x: stx, y: y - 20, size: 10, font: f, color: brandGreen });
    stx += f.widthOfTextAtSize(run, 10);
  }
  page.drawText(`Verification Code: ${sanitizeText(verificationCode)}`, {
    x: MARGIN_X + 90,
    y: y - 38,
    size: 8.5,
    font: latinBold,
    color: inkDark,
  });
  page.drawText(`SHA-256: ${sanitizeText(record.content_hash)}`, {
    x: MARGIN_X + 90,
    y: y - 52,
    size: 7.2,
    font: latinRegular,
    color: inkMuted,
  });
  page.drawText(`Approved Timestamp (UTC): ${sanitizeText(platform.signed_at)}`, {
    x: MARGIN_X + 90,
    y: y - 66,
    size: 7.5,
    font: latinRegular,
    color: inkMuted,
  });

  // --- Footer with page numbers on every page ---
  const totalPages = pages.length;
  for (let i = 0; i < totalPages; i++) {
    const p = pages[i];
    p.drawLine({
      start: { x: MARGIN_X, y: 36 },
      end: { x: RIGHT_X, y: 36 },
      thickness: 0.5,
      color: borderLight,
    });
    const footerRtl = visual(`منصة Insti DZ — عقد رقم ${record.number}`);
    const fw = measureVisual(footerRtl, 8, false);
    let fx = RIGHT_X - fw;
    for (const run of splitRuns(footerRtl)) {
      const f = pickFont(run, false);
      p.drawText(run, { x: fx, y: 22, size: 8, font: f, color: inkMuted });
      fx += f.widthOfTextAtSize(run, 8);
    }
    p.drawText(`Page ${i + 1} / ${totalPages}`, {
      x: MARGIN_X,
      y: 22,
      size: 8,
      font: latinRegular,
      color: inkMuted,
    });
  }

  return doc.save();
}