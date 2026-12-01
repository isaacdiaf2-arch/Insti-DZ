import { describe, it, expect } from "vitest";
import { canonicalContract, sha256 } from "./contract-integrity";
import { buildContractPdf } from "./contract-pdf.server";
import {
  DEFAULT_CONTRACT_TEMPLATE,
  addMonthsIso,
  computeContractProgress,
  contractFieldsSchema,
  extendedContractFieldsSchema,
  isExpiringSoon,
  isProviderReadyForSigning,
  matchesPlatformFilter,
  parseContractLegalText,
  serializeContractLegalText,
  signatureSchema,
} from "./official-contract.shared";

const fields = {
  institution_name: "مدرسة",
  legal_form: "مؤسسة",
  address: "الجزائر",
  institution_nif: "123",
  commercial_register: "456",
  manager_name: "المدير",
  manager_capacity: "مدير",
  contract_date: "2026-11-01",
  signing_place: "الجزائر",
};

const fullFields = {
  ...fields,
  institution_type: "مدرسة خاصة",
  accreditation_number: "ACC-2026-01",
  wilaya: "الجزائر",
  commune: "باب الزوار",
  country: "الجزائر",
  manager_phone: "0550123456",
  manager_email: "director@ecole.dz",
  manager_id_number: "1000200030004000",
  start_date: "2026-11-01",
  end_date: "2027-10-31",
  duration_months: 12,
  subscription_type: "الباقة المؤسسية الشاملة (SaaS)",
  annual_amount: 9000,
  payment_method: "الحساب البريدي الجاري (CCP)",
  contract_notes: "ملاحظة تعاقدية اختبارية",
};

const samplePngBase64 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("Official contract invariants", () => {
  it("requires all variable fields before review", () => {
    expect(contractFieldsSchema.safeParse({ ...fields, institution_nif: "" }).success).toBe(false);
  });

  it("rejects caller supplied legal clauses", () => {
    expect(contractFieldsSchema.safeParse({ ...fields, legal_text: "changed" }).success).toBe(false);
  });

  it("requires explicit consent rather than only a drawing", () => {
    expect(
      signatureSchema.safeParse({
        id: "d18597b7-8f63-43a8-ae84-1e5d802a83be",
        signature: "data:image/png;base64,YWJj",
        password: "secret",
        expected_hash: "a".repeat(64),
        consent: false,
      }).success,
    ).toBe(false);
  });

  it("rejects a non-existent calendar date", () => {
    expect(contractFieldsSchema.safeParse({ ...fields, contract_date: "2026-02-30" }).success).toBe(false);
  });

  it("keeps the digest stable after database JSON key reordering", async () => {
    const a = { number: "SDZ-1", version: "v1", legal_text: "fixed", fields, provider: { nin: "1", nif: "2" } };
    const b = { ...a, fields: Object.fromEntries(Object.entries(fields).reverse()), provider: { nif: "2", nin: "1" } };
    expect(await sha256(canonicalContract(a))).toBe(await sha256(canonicalContract(b)));
  });

  it("detects any alteration in signed fields", async () => {
    const a = { number: "SDZ-1", version: "v1", legal_text: "fixed", fields, provider: {} };
    expect(await sha256(canonicalContract(a))).not.toBe(
      await sha256(canonicalContract({ ...a, fields: { ...fields, manager_name: "other" } })),
    );
  });

  it("detects a changed final PDF byte", async () => {
    expect(await sha256(new Uint8Array([37, 80, 68, 70]))).not.toBe(
      await sha256(new Uint8Array([37, 80, 68, 71])),
    );
  });
});

describe("Unified Institutional Contract system", () => {
  it("validates extended contract fields and enforces end_date >= start_date", () => {
    expect(extendedContractFieldsSchema.safeParse(fullFields).success).toBe(true);
    const badRange = extendedContractFieldsSchema.safeParse({
      ...fullFields,
      start_date: "2026-11-10",
      end_date: "2026-11-01",
    });
    expect(badRange.success).toBe(false);
  });

  it("computes addMonthsIso and progress accurately", () => {
    expect(addMonthsIso("2026-01-01", 12)).toBe("2026-12-31");
    expect(computeContractProgress(fullFields)).toEqual({ completed: 19, total: 19, percent: 100 });
    expect(computeContractProgress({ ...fullFields, institution_nif: "" }).completed).toBe(18);
  });

  it("serializes and parses 13 legal clauses cleanly", () => {
    expect(DEFAULT_CONTRACT_TEMPLATE.clauses).toHaveLength(13);
    const serialized = serializeContractLegalText(DEFAULT_CONTRACT_TEMPLATE);
    const parsed = parseContractLegalText(serialized);
    expect(parsed.clauses).toHaveLength(13);
    expect(parsed.preamble).toBe(DEFAULT_CONTRACT_TEMPLATE.preamble);
  });

  it("blocks signing when Party 2 official NIN/NIF/signer data is incomplete", () => {
    expect(isProviderReadyForSigning(null)).toBe(false);
    expect(isProviderReadyForSigning({ trade_name: "Insti DZ", nin: "", nif: "123", signer_name: "أحمد", signer_capacity: "مدير" })).toBe(false);
    expect(
      isProviderReadyForSigning({
        trade_name: "Insti DZ",
        nin: "199000011112222333",
        nif: "002616000000123",
        signer_name: "أحمد بن علي",
        signer_capacity: "المدير العام",
      }),
    ).toBe(true);
  });

  it("filters contracts across all platform tabs and detects expiring-soon contracts", () => {
    const soon = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    const activeSoon = { state: "active", fields: { ...fullFields, end_date: soon } };
    expect(isExpiringSoon(activeSoon.fields, activeSoon.state)).toBe(true);
    expect(matchesPlatformFilter(activeSoon, "approved")).toBe(true);
    expect(matchesPlatformFilter(activeSoon, "expiring_soon")).toBe(true);
    expect(matchesPlatformFilter({ state: "awaiting_platform_review" }, "review")).toBe(true);
    expect(matchesPlatformFilter({ state: "awaiting_platform_signature" }, "awaiting_signature")).toBe(true);
    expect(matchesPlatformFilter({ state: "awaiting_final_approval" }, "awaiting_approval")).toBe(true);
    expect(matchesPlatformFilter({ state: "returned" }, "returned_rejected")).toBe(true);
  });

  it("generates a valid self-contained A4 Arabic PDF with QR code and dual signatures", async () => {
    const provider = {
      trade_name: "Insti DZ",
      activity: "تطوير وتقديم حلول برمجية ومنصات تعليمية رقمية",
      address: "الجزائر العاصمة",
      phone: "0550000000",
      email: "contracts@studydz.dz",
      nin: "198501010011223344",
      nif: "002616012345678",
      commercial_register: "16/00-9988776B26",
      signer_name: "مسؤول المنصة",
      signer_capacity: "مدير منصة Insti DZ",
    };
    const legalText = serializeContractLegalText(DEFAULT_CONTRACT_TEMPLATE);
    const contentHash = await sha256(
      canonicalContract({
        number: "IDZ-2026-0001",
        version: "IDZ_CONTRACT_V2",
        legal_text: legalText,
        fields: fullFields,
        provider,
      }),
    );

    const instEv = {
      actor_id: "11111111-1111-4111-8111-111111111111",
      name: fullFields.manager_name,
      email: fullFields.manager_email,
      role: "institution_admin",
      capacity: fullFields.manager_capacity,
      signed_date: "2026-11-01",
      consent: true as const,
      signed_at: "2026-11-01T10:00:00.000Z",
      consented_at: "2026-11-01T09:55:00.000Z",
      content_hash: contentHash,
      signature: samplePngBase64,
      authentication: "password_reverified",
    };
    const platEv = {
      actor_id: "22222222-2222-4222-8222-222222222222",
      name: provider.signer_name,
      email: provider.email,
      role: "platform_admin",
      capacity: provider.signer_capacity,
      signed_date: "2026-11-01",
      consent: true as const,
      signed_at: "2026-11-01T11:00:00.000Z",
      content_hash: contentHash,
      signature: samplePngBase64,
      authentication: "password_reverified",
    };

    const bytes = await buildContractPdf(
      {
        id: "33333333-3333-4333-8333-333333333333",
        number: "IDZ-2026-0001",
        version: "IDZ_CONTRACT_V2",
        fields: fullFields,
        provider,
        legal_text: legalText,
        content_hash: contentHash,
        institution_evidence: instEv,
        platform_evidence: platEv,
      },
      platEv,
      "https://instidz.example",
    );

    expect(bytes.length).toBeGreaterThan(5000);
    expect(new TextDecoder().decode(bytes.slice(0, 8))).toContain("%PDF-1.");
    const hash = await sha256(bytes);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
  });
});