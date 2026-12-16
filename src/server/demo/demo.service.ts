import type { DbClient } from "@/server/db/adapter";
import { authRepository } from "@/server/auth/auth.repository";
import { hashPassword, verifyPassword } from "@/server/auth/crypto";
import {
  DEMO_ACCOUNT_IDS,
  DEMO_ACCOUNTS,
  DEMO_INSTITUTION_EMAIL,
  DEMO_INSTITUTION_ID,
  DEMO_INSTITUTION_NAME,
  type DemoRoleKey,
} from "@/lib/demo.shared";
import { assertDemoModeAllowed } from "@/lib/demo-policy";

export const DEMO_IDS = {
  institution: DEMO_INSTITUTION_ID,
  institution_admin: DEMO_ACCOUNT_IDS.institution_admin,
  teacher: DEMO_ACCOUNT_IDS.teacher,
  student: DEMO_ACCOUNT_IDS.student,
  classId: "cccccccc-cccc-cccc-cccc-cccccccccccc",
  subjectId: "ssssssss-ssss-ssss-ssss-ssssssssssss",
  roomId: "44444444-4444-4444-4444-444444444441",
  programId: "55555555-5555-5555-5555-555555555551",
  specializationId: "66666666-6666-6666-6666-666666666661",
  levelId: "77777777-7777-7777-7777-777777777771",
  groupId: "88888888-8888-8888-8888-888888888881",
  moduleId: "99999999-9999-9999-9999-999999999991",
  skillId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1",
  examId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1",
  question1Id: "dddddddd-dddd-dddd-dddd-ddddddddddd1",
  question2Id: "dddddddd-dddd-dddd-dddd-ddddddddddd2",
  quizAssessmentId: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1",
  homeworkAssessmentId: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee2",
  lesson1Id: "ffffffff-ffff-ffff-ffff-fffffffffff1",
  lesson2Id: "ffffffff-ffff-ffff-ffff-fffffffffff2",
  announcement1Id: "12121212-1212-1212-1212-121212121211",
  announcement2Id: "12121212-1212-1212-1212-121212121212",
  paymentId: "13131313-1313-1313-1313-131313131311",
} as const;

function futureDateString(daysAhead = 365): string {
  return new Date(Date.now() + daysAhead * 86_400_000).toISOString().slice(0, 10);
}

function todayDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Idempotently ensures a separate, realistic demo institution and its three role accounts
 * (institution_admin, teacher, student) plus linked academic records exist in PostgreSQL.
 */
export async function ensureDemoEnvironment(db: DbClient) {
  assertDemoModeAllowed();
  const repo = authRepository(db);
  const validSubscriptionEnd = futureDateString(365);

  // 1. Demo institution (isolated tenant)
  const { data: existingInst, error: instLookupErr } = await db
    .from("institutions")
    .select("id, status, subscription_end")
    .eq("email", DEMO_INSTITUTION_EMAIL)
    .maybeSingle();
  if (instLookupErr) throw new Error(instLookupErr.message);

  let institutionId: string = existingInst?.id ?? DEMO_IDS.institution;
  if (!existingInst) {
    const { data: insertedInst, error: instInsertErr } = await db
      .from("institutions")
      .insert({
        id: institutionId,
        name: DEMO_INSTITUTION_NAME,
        name_fr: "Etablissement Demo Insti DZ",
        type: "مدرسة خاصة",
        wilaya: "الجزائر",
        commune: "بئر مراد رايس",
        address: "حي المنظر الجميل، بئر مراد رايس",
        phone: "0550000000",
        email: DEMO_INSTITUTION_EMAIL,
        status: "active",
        is_trial: false,
        subscription_end: validSubscriptionEnd,
      })
      .select("id")
      .single();
    if (instInsertErr) throw new Error(instInsertErr.message);
    if (insertedInst?.id) institutionId = insertedInst.id;
  } else {
    const needsReactivation =
      existingInst.status !== "active" ||
      !existingInst.subscription_end ||
      String(existingInst.subscription_end) <= todayDateString();
    if (needsReactivation) {
      await db
        .from("institutions")
        .update({
          status: "active",
          is_trial: false,
          subscription_end: validSubscriptionEnd,
        })
        .eq("id", institutionId);
    }
  }

  // 2. Demo user accounts via authRepository (Migration 0011 compatible)
  async function ensureDemoUser(key: DemoRoleKey): Promise<string> {
    const account = DEMO_ACCOUNTS[key];
    const existingAuth = await repo.findAuthRecordByEmail(account.email);
    let userId: string;

    if (!existingAuth) {
      const created = await repo.createProfile({
        id: DEMO_IDS[key],
        email: account.email,
        first_name: account.firstName,
        last_name: account.lastName,
        institution_id: institutionId,
        password_hash: hashPassword(account.password),
      });
      userId = created.id;
    } else {
      userId = existingAuth.id;
      if (
        existingAuth.institution_id !== institutionId ||
        existingAuth.first_name !== account.firstName ||
        existingAuth.last_name !== account.lastName
      ) {
        await db
          .from("profiles")
          .update({
            institution_id: institutionId,
            first_name: account.firstName,
            last_name: account.lastName,
          })
          .eq("id", userId);
      }

      if (!existingAuth.password_hash || !verifyPassword(account.password, existingAuth.password_hash)) {
        try {
          await repo.updatePasswordHash(userId, hashPassword(account.password));
        } catch (pwSyncErr: any) {
          const msg = String(pwSyncErr?.cause?.message || pwSyncErr?.message || "");
          if (!msg.includes("password_hash") && !msg.includes("تعذّر تحديث كلمة المرور")) {
            throw pwSyncErr;
          }
        }
      }

      if (existingAuth.totp_enabled) {
        if (db?.drizzle) {
          const { error: disErr } = await db.rpc("auth_disable_totp", { _user_id: userId });
          if (disErr && (disErr.code === "42883" || /does not exist/i.test(String(disErr.message ?? "")))) {
            await db.from("profiles").update({ totp_enabled: false }).eq("id", userId);
          }
        } else {
          await db.from("profiles").update({ totp_enabled: false }).eq("id", userId);
        }
      }
    }

    await repo.assignRole(userId, key, institutionId);
    return userId;
  }

  const adminId = await ensureDemoUser("institution_admin");
  const teacherId = await ensureDemoUser("teacher");
  const studentId = await ensureDemoUser("student");

  // 3. Class & Subject & Enrollment
  const { data: existingClass } = await db
    .from("classes")
    .select("id")
    .eq("institution_id", institutionId)
    .eq("name", "قسم تجريبي")
    .maybeSingle();

  let classId: string = existingClass?.id ?? DEMO_IDS.classId;
  if (!existingClass) {
    const { data: insertedClass } = await db
      .from("classes")
      .insert({
        id: classId,
        institution_id: institutionId,
        name: "قسم تجريبي",
        stage: "متوسط",
      })
      .select("id")
      .single();
    if (insertedClass?.id) classId = insertedClass.id;
  }

  const { data: existingSubject } = await db
    .from("subjects")
    .select("id, teacher_id")
    .eq("institution_id", institutionId)
    .eq("class_id", classId)
    .eq("name", "الرياضيات")
    .maybeSingle();

  let subjectId: string = existingSubject?.id ?? DEMO_IDS.subjectId;
  if (!existingSubject) {
    const { data: insertedSub } = await db
      .from("subjects")
      .insert({
        id: subjectId,
        institution_id: institutionId,
        class_id: classId,
        name: "الرياضيات",
        teacher_id: teacherId,
      })
      .select("id")
      .single();
    if (insertedSub?.id) subjectId = insertedSub.id;
  } else if (existingSubject.teacher_id !== teacherId) {
    await db.from("subjects").update({ teacher_id: teacherId }).eq("id", subjectId);
  }

  const { data: existingEnrollment } = await db
    .from("enrollments")
    .select("id")
    .eq("student_id", studentId)
    .eq("class_id", classId)
    .maybeSingle();
  if (!existingEnrollment) {
    await db.from("enrollments").insert({
      institution_id: institutionId,
      class_id: classId,
      student_id: studentId,
    });
  }

  // 4. Academic structure (program -> specialization -> level -> group -> module -> skill + group_membership)
  const { data: existingProgram } = await db
    .from("programs")
    .select("id")
    .eq("institution_id", institutionId)
    .eq("name", "التعليم المتوسط")
    .maybeSingle();
  let programId: string = existingProgram?.id ?? DEMO_IDS.programId;
  if (!existingProgram) {
    const { data: created } = await db
      .from("programs")
      .insert({
        id: programId,
        institution_id: institutionId,
        name: "التعليم المتوسط",
        code: "BEM-DEMO",
        kind: "program",
        description: "برنامج التعليم المتوسط التجريبي",
      })
      .select("id")
      .single();
    if (created?.id) programId = created.id;
  }

  const { data: existingSpec } = await db
    .from("specializations")
    .select("id")
    .eq("institution_id", institutionId)
    .eq("program_id", programId)
    .eq("name", "الجذع المشترك")
    .maybeSingle();
  let specializationId: string = existingSpec?.id ?? DEMO_IDS.specializationId;
  if (!existingSpec) {
    const { data: created } = await db
      .from("specializations")
      .insert({
        id: specializationId,
        institution_id: institutionId,
        program_id: programId,
        name: "الجذع المشترك",
        code: "TC-DEMO",
        kind: "specialization",
      })
      .select("id")
      .single();
    if (created?.id) specializationId = created.id;
  }

  const { data: existingLevel } = await db
    .from("academic_levels")
    .select("id")
    .eq("institution_id", institutionId)
    .eq("specialization_id", specializationId)
    .eq("name", "الرابعة متوسط")
    .maybeSingle();
  let levelId: string = existingLevel?.id ?? DEMO_IDS.levelId;
  if (!existingLevel) {
    const { data: created } = await db
      .from("academic_levels")
      .insert({
        id: levelId,
        institution_id: institutionId,
        program_id: programId,
        specialization_id: specializationId,
        name: "الرابعة متوسط",
        order_index: 1,
        duration_months: 9,
      })
      .select("id")
      .single();
    if (created?.id) levelId = created.id;
  }

  const { data: existingGroup } = await db
    .from("groups")
    .select("id")
    .eq("institution_id", institutionId)
    .eq("name", "الفوج التجريبي 1")
    .maybeSingle();
  let groupId: string = existingGroup?.id ?? DEMO_IDS.groupId;
  if (!existingGroup) {
    const { data: created } = await db
      .from("groups")
      .insert({
        id: groupId,
        institution_id: institutionId,
        level_id: levelId,
        class_id: classId,
        name: "الفوج التجريبي 1",
        capacity: 30,
      })
      .select("id")
      .single();
    if (created?.id) groupId = created.id;
  }

  const { data: existingModule } = await db
    .from("modules")
    .select("id, teacher_id")
    .eq("institution_id", institutionId)
    .eq("level_id", levelId)
    .eq("name", "الرياضيات")
    .maybeSingle();
  let moduleId: string = existingModule?.id ?? DEMO_IDS.moduleId;
  if (!existingModule) {
    const { data: created } = await db
      .from("modules")
      .insert({
        id: moduleId,
        institution_id: institutionId,
        level_id: levelId,
        specialization_id: specializationId,
        name: "الرياضيات",
        code: "MATH-4M",
        coefficient: 4,
        hours: 5,
        teacher_id: teacherId,
      })
      .select("id")
      .single();
    if (created?.id) moduleId = created.id;
  } else if (existingModule.teacher_id !== teacherId) {
    await db.from("modules").update({ teacher_id: teacherId }).eq("id", moduleId);
  }

  const { data: existingSkill } = await db
    .from("skills")
    .select("id")
    .eq("institution_id", institutionId)
    .eq("module_id", moduleId)
    .eq("name", "الحساب والجبر")
    .maybeSingle();
  let skillId: string = existingSkill?.id ?? DEMO_IDS.skillId;
  if (!existingSkill) {
    const { data: created } = await db
      .from("skills")
      .insert({
        id: skillId,
        institution_id: institutionId,
        module_id: moduleId,
        name: "الحساب والجبر",
        weight: 1,
      })
      .select("id")
      .single();
    if (created?.id) skillId = created.id;
  }

  const { data: existingGm } = await db
    .from("group_memberships")
    .select("id")
    .eq("group_id", groupId)
    .eq("student_id", studentId)
    .maybeSingle();
  if (!existingGm) {
    await db.from("group_memberships").insert({
      institution_id: institutionId,
      group_id: groupId,
      student_id: studentId,
    });
  }

  // 5. Room & Schedule entries (include today + Wednesday so both Today & Week views are populated)
  const { data: existingRoom } = await db
    .from("rooms")
    .select("id")
    .eq("institution_id", institutionId)
    .ilike("name", "القاعة A1")
    .maybeSingle();
  let roomId: string = existingRoom?.id ?? DEMO_IDS.roomId;
  if (!existingRoom) {
    const { data: created } = await db
      .from("rooms")
      .insert({
        id: roomId,
        institution_id: institutionId,
        name: "القاعة A1",
        capacity: 30,
      })
      .select("id")
      .single();
    if (created?.id) roomId = created.id;
  }

  const todayDow = new Date().getDay();
  const secondDow = todayDow === 3 ? 1 : 3;
  const scheduleSlots = [
    { day_of_week: todayDow, period_index: 1, start_time: "08:00", end_time: "09:30" },
    { day_of_week: secondDow, period_index: 2, start_time: "10:00", end_time: "11:30" },
  ];
  for (const slot of scheduleSlots) {
    const { data: existingSched } = await db
      .from("schedules")
      .select("id")
      .eq("institution_id", institutionId)
      .eq("class_id", classId)
      .eq("day_of_week", slot.day_of_week)
      .eq("start_time", slot.start_time)
      .eq("archived", false)
      .maybeSingle();
    if (!existingSched) {
      await db.from("schedules").insert({
        institution_id: institutionId,
        class_id: classId,
        subject_id: subjectId,
        teacher_id: teacherId,
        room_id: roomId,
        day_of_week: slot.day_of_week,
        period_index: slot.period_index,
        start_time: slot.start_time,
        end_time: slot.end_time,
        label: "حصة الرياضيات",
      });
    }
  }

  // 6. Published lessons
  const { data: existingLessons } = await db
    .from("lessons")
    .select("id, title")
    .eq("institution_id", institutionId);
  const lessonTitles = new Set((existingLessons ?? []).map((l: any) => l.title));

  if (!lessonTitles.has("مدخل إلى المعادلات من الدرجة الأولى")) {
    await db.from("lessons").insert({
      id: DEMO_IDS.lesson1Id,
      institution_id: institutionId,
      class_id: classId,
      subject_id: subjectId,
      group_id: groupId,
      module_id: moduleId,
      teacher_id: teacherId,
      title: "مدخل إلى المعادلات من الدرجة الأولى",
      description: "شرح مبسط لطرق حل المعادلات الخطية بمجهول واحد مع أمثلة تطبيقية.",
      content: "لحل المعادلة ax + b = 0 ننقل الحد الثابت إلى الطرف الثاني مع تغيير الإشارة ثم نقسم على المعامل a (حيث a ≠ 0).",
      published: true,
    });
  }
  if (!lessonTitles.has("مبرهنة طالس وتطبيقاتها الهندسية")) {
    await db.from("lessons").insert({
      id: DEMO_IDS.lesson2Id,
      institution_id: institutionId,
      class_id: classId,
      subject_id: subjectId,
      group_id: groupId,
      module_id: moduleId,
      teacher_id: teacherId,
      title: "مبرهنة طالس وتطبيقاتها الهندسية",
      description: "حساب الأطوال وإثبات التوازي باستعمال النسب المثلثية وتناسب الأطوال.",
      content: "إذا قطع مستقيمان متوازيان مستقيمين متقاطعين فإن أطوال القطع الناتجة متناسبة.",
      published: true,
    });
  }

  // 7. Exam + Questions + Options + Quiz Assessment + Graded Homework Assessment + Result
  const { data: existingExam } = await db
    .from("exams")
    .select("id")
    .eq("institution_id", institutionId)
    .eq("title", "اختبار تجريبي في الرياضيات")
    .maybeSingle();

  let examId: string = existingExam?.id ?? DEMO_IDS.examId;
  if (!existingExam) {
    const { data: createdExam } = await db
      .from("exams")
      .insert({
        id: examId,
        institution_id: institutionId,
        class_id: classId,
        subject_id: subjectId,
        group_id: groupId,
        module_id: moduleId,
        teacher_id: teacherId,
        title: "اختبار تجريبي في الرياضيات",
        description: "اختبار تفاعلي قصير حول المعادلات والنشر والتبسيط.",
        duration_minutes: 20,
        published: true,
      })
      .select("id")
      .single();
    if (createdExam?.id) examId = createdExam.id;

    const { data: q1 } = await db
      .from("questions")
      .insert({
        id: DEMO_IDS.question1Id,
        institution_id: institutionId,
        exam_id: examId,
        text: "ما هو حل المعادلة: 2x + 6 = 14 ؟",
        type: "single_choice",
        points: 10,
        order_index: 0,
      })
      .select("id")
      .single();
    const q1Id = q1?.id ?? DEMO_IDS.question1Id;

    await db.from("options").insert([
      { institution_id: institutionId, question_id: q1Id, text: "x = 4", is_correct: true, order_index: 0 },
      { institution_id: institutionId, question_id: q1Id, text: "x = 5", is_correct: false, order_index: 1 },
      { institution_id: institutionId, question_id: q1Id, text: "x = 10", is_correct: false, order_index: 2 },
    ]);

    const { data: q2 } = await db
      .from("questions")
      .insert({
        id: DEMO_IDS.question2Id,
        institution_id: institutionId,
        exam_id: examId,
        text: "ما هو ناتج نشر العبارة: 3(x + 2) ؟",
        type: "single_choice",
        points: 10,
        order_index: 1,
      })
      .select("id")
      .single();
    const q2Id = q2?.id ?? DEMO_IDS.question2Id;

    await db.from("options").insert([
      { institution_id: institutionId, question_id: q2Id, text: "3x + 2", is_correct: false, order_index: 0 },
      { institution_id: institutionId, question_id: q2Id, text: "3x + 6", is_correct: true, order_index: 1 },
      { institution_id: institutionId, question_id: q2Id, text: "x + 6", is_correct: false, order_index: 2 },
    ]);
  }

  // Quiz assessment linked to exam_id (required by AGENTS.md & quizService)
  const { data: existingQuizAssessment } = await db
    .from("assessments")
    .select("id")
    .eq("institution_id", institutionId)
    .eq("exam_id", examId)
    .eq("kind", "quiz")
    .maybeSingle();

  if (!existingQuizAssessment) {
    await db.from("assessments").insert({
      id: DEMO_IDS.quizAssessmentId,
      institution_id: institutionId,
      exam_id: examId,
      group_id: groupId,
      module_id: moduleId,
      skill_id: skillId,
      level_id: levelId,
      specialization_id: specializationId,
      program_id: programId,
      teacher_id: teacherId,
      title: "اختبار تجريبي في الرياضيات",
      kind: "quiz",
      max_score: 20,
      weight: 1,
      held_on: todayDateString(),
      description: "اختبار إلكتروني جاهز للاجتياز من حساب الطالب التجريبي.",
      published: true,
      published_at: new Date().toISOString(),
      results_published: true,
    });
  }

  // Graded continuous/test assessment so Results & Gradebook tabs have live records
  const { data: existingContinuous } = await db
    .from("assessments")
    .select("id")
    .eq("institution_id", institutionId)
    .eq("title", "فرض محروس — الفصل الأول")
    .maybeSingle();

  let continuousId: string = existingContinuous?.id ?? DEMO_IDS.homeworkAssessmentId;
  if (!existingContinuous) {
    const { data: createdAss } = await db
      .from("assessments")
      .insert({
        id: continuousId,
        institution_id: institutionId,
        group_id: groupId,
        module_id: moduleId,
        skill_id: skillId,
        level_id: levelId,
        specialization_id: specializationId,
        program_id: programId,
        teacher_id: teacherId,
        title: "فرض محروس — الفصل الأول",
        kind: "test",
        max_score: 20,
        weight: 1,
        held_on: todayDateString(),
        description: "تقييم دوري لمادة الرياضيات.",
        published: true,
        published_at: new Date().toISOString(),
        results_published: true,
      })
      .select("id")
      .single();
    if (createdAss?.id) continuousId = createdAss.id;
  }

  const { data: existingResult } = await db
    .from("results")
    .select("id")
    .eq("assessment_id", continuousId)
    .eq("student_id", studentId)
    .maybeSingle();
  if (!existingResult) {
    await db.from("results").insert({
      institution_id: institutionId,
      assessment_id: continuousId,
      student_id: studentId,
      score: 17,
      note: "أداء ممتاز ومرتب",
      recorded_by: teacherId,
    });
  }

  // 8. Sample attendance record for today
  const sessionDate = todayDateString();
  const { data: existingAttendance } = await db
    .from("attendance_records")
    .select("id")
    .eq("institution_id", institutionId)
    .eq("student_id", studentId)
    .eq("session_date", sessionDate)
    .eq("period_index", 1)
    .maybeSingle();
  if (!existingAttendance) {
    await db.from("attendance_records").insert({
      institution_id: institutionId,
      student_id: studentId,
      class_id: classId,
      subject_id: subjectId,
      group_id: groupId,
      module_id: moduleId,
      session_date: sessionDate,
      period_index: 1,
      status: "present",
      minutes_late: 0,
      recorded_by: teacherId,
    });
  }

  // 9. Announcements
  const { data: existingAnnouncements } = await db
    .from("announcements")
    .select("title")
    .eq("institution_id", institutionId);
  const annTitles = new Set((existingAnnouncements ?? []).map((a: any) => a.title));

  if (!annTitles.has("مرحبًا بكم في المؤسسة التجريبية Insti DZ")) {
    await db.from("announcements").insert({
      id: DEMO_IDS.announcement1Id,
      institution_id: institutionId,
      author_id: adminId,
      class_id: classId,
      title: "مرحبًا بكم في المؤسسة التجريبية Insti DZ",
      body: "هذه بيئة تجريبية متكاملة لاستعراض إدارة المؤسسة، متابعة الأستاذ، واجتياز الدروس والاختبارات كطالب.",
    });
  }
  if (!annTitles.has("تذكير: الاختبار التجريبي متاح الآن")) {
    await db.from("announcements").insert({
      id: DEMO_IDS.announcement2Id,
      institution_id: institutionId,
      author_id: teacherId,
      class_id: classId,
      title: "تذكير: الاختبار التجريبي متاح الآن",
      body: "يمكن لطلبة القسم التجريبي اجتياز اختبار الرياضيات من تبويب الاختبارات.",
    });
  }

  // 10. Verified subscription payment row
  const { data: existingPayment } = await db
    .from("payments")
    .select("id")
    .eq("institution_id", institutionId)
    .maybeSingle();
  if (!existingPayment) {
    await db.from("payments").insert({
      id: DEMO_IDS.paymentId,
      institution_id: institutionId,
      amount: 9000,
      method: "ccp",
      reference: "DEMO-2026-001",
      status: "verified",
      note: "اشتراك تجريبي سنوي مفعّل",
      expires_at: new Date(Date.now() + 365 * 86_400_000).toISOString(),
    });
  }

  return {
    institutionId,
    adminId,
    teacherId,
    studentId,
    classId,
    subjectId,
    groupId,
    moduleId,
    examId,
  };
}
