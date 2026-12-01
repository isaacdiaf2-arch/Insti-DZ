import { matchesTotpWindow } from "./totp.functions";

/**
 * Verifies a 6-digit TOTP code OR a single-use backup code during 2FA login / step-up.
 * Decrypts AES-256-GCM stored secrets and removes any consumed backup code from DB.
 */
export async function verifyTotpOrBackupCode(
  db: any,
  userId: string,
  submittedCode: string,
  authSecret?: string,
): Promise<{ required: boolean; verified: boolean }> {
  const { decryptSensitiveValue, getAuthSecret, hashBackupCode } = await import(
    "@/server/auth/crypto"
  );
  const resolvedSecret = authSecret ?? getAuthSecret();

  let { data: profile, error } = db?.drizzle
    ? await db.rpc("auth_get_totp_record", { _user_id: userId })
    : await db
        .from("profiles")
        .select("totp_secret, totp_enabled, totp_backup_codes")
        .eq("id", userId)
        .maybeSingle();

  if (error && (error.code === "42883" || /does not exist/i.test(String(error.message ?? "")))) {
    ({ data: profile, error } = await db
      .from("profiles")
      .select("totp_secret, totp_enabled, totp_backup_codes")
      .eq("id", userId)
      .maybeSingle());
  }

  if (error) {
    throw new Error("تعذر التحقق من إعدادات المصادقة الثنائية.");
  }

  if (!profile?.totp_enabled || !profile?.totp_secret) {
    return { required: false, verified: true };
  }

  const normalizedCode = submittedCode.replace(/\s+/g, "").toLowerCase();
  let decryptedBase32: string;
  try {
    decryptedBase32 = decryptSensitiveValue(profile.totp_secret, resolvedSecret);
  } catch {
    throw new Error("تعذر قراءة مفتاح المصادقة الثنائية. يرجى التواصل مع الإدارة لإعادة تهيئته.");
  }

  if (await matchesTotpWindow(decryptedBase32, normalizedCode)) {
    return { required: true, verified: true };
  }

  // Fallback check against single-use backup codes (stored hashed, or legacy plaintext)
  const storedCodes: string[] = Array.isArray(profile.totp_backup_codes)
    ? profile.totp_backup_codes
    : [];
  if (storedCodes.length > 0 && normalizedCode.length >= 6) {
    const candidateHash = hashBackupCode(normalizedCode, resolvedSecret);
    const matchIndex = storedCodes.findIndex(
      (entry) => entry === candidateHash || entry === normalizedCode,
    );
    if (matchIndex !== -1) {
      const remaining = storedCodes.filter((_, idx) => idx !== matchIndex);
      if (db?.drizzle) {
        let { error: updErr } = await db.rpc("auth_update_totp_backup_codes", {
          _user_id: userId,
          _backup_codes: remaining,
        });
        if (updErr && (updErr.code === "42883" || /does not exist/i.test(String(updErr.message ?? "")))) {
          ({ error: updErr } = await db
            .from("profiles")
            .update({ totp_backup_codes: remaining })
            .eq("id", userId));
        }
        if (updErr) {
          throw new Error("تعذر تحديث أكواد الاستعادة الاحتياطية.");
        }
      } else {
        const { error: updErr } = await db
          .from("profiles")
          .update({ totp_backup_codes: remaining })
          .eq("id", userId);
        if (updErr) {
          throw new Error("تعذر تحديث أكواد الاستعادة الاحتياطية.");
        }
      }
      return { required: true, verified: true };
    }
  }

  return { required: true, verified: false };
}
