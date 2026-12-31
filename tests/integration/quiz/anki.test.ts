import { randomUUID } from "node:crypto";
import { strToU8, zipSync } from "fflate";
import postgres from "postgres";
import { afterAll, expect, it } from "vitest";
import sql from "@/database/pgsql";
import { exportAnkiPackage, importAnkiPackage } from "@/lib/quiz/anki";
import { loadAnkiExport, saveAnkiImport } from "@/lib/quiz/anki-cards";
import { importAnkiFields } from "@/lib/quiz/anki-content";
import { requireE2EDatabaseUrl } from "../helpers/env";

const fixture = postgres(requireE2EDatabaseUrl(), { max: 1 });
afterAll(async () => { await Promise.all([fixture.end(), sql.end()]); });

it("round-trips an owned course and keeps one card per Anki GUID and ordinal", async () => {
  const author = randomUUID();
  const student = randomUUID();
  const originalNote = randomUUID();
  const destination = randomUUID();
  try {
    for (const [user, note] of [[author, originalNote], [student, destination]]) {
      await fixture`
        INSERT INTO app.login (user_id, email, hashed_password, email_verified, is_active)
        VALUES (${user}, ${`anki-${user}@example.test`}, 'unused', true, true)
      `;
      await fixture`
        INSERT INTO app.notes (note_id, user_id, title, content, canvas_course_id, is_folder)
        VALUES (${note}, ${user}, 'Biology.md', ${"---\ntags: [cells]\n---\nResearch notes"}, 323, false)
      `;
    }
    const original = [
      { type: "mcq", front: "What stores DNA?", back: "Nucleus", details: "The nuclear membrane encloses it.",
        options: [{ text: "Ribosome", is_correct: false }, { text: "Nucleus", is_correct: true },
          { text: "Ribosome", is_correct: false }] },
      { type: "fill_in", front: "A cell's energy carrier is ____.", back: "ATP", details: "ATP carries chemical energy.", options: null },
      { type: "basic", front: "Bonjour", back: "Hello", details: "", options: null },
    ];
    for (const card of original) {
      await fixture`
        WITH question AS (
          INSERT INTO app.quiz_questions (user_id, note_id, question_type, bloom_level, question_text, correct_answer, explanation, options, origin)
          VALUES (${author}, ${originalNote}, ${card.type}, 1, ${card.front}, ${card.back}, ${card.details}, ${card.options ? fixture.json(card.options) : null}, 'section')
          RETURNING id
        )
        INSERT INTO app.quiz_cards (user_id, question_id, state, reps)
        SELECT ${author}, id, 'review', 5 FROM question
      `;
    }

    const { name, cards } = await loadAnkiExport(author, { courseId: 323 });
    const archive = await exportAnkiPackage(name, cards);
    const parsed = await importAnkiPackage(archive);
    expect(parsed.skipped).toBe(0);
    expect(parsed.cards).toHaveLength(3);
    expect(parsed.cards).toEqual(expect.arrayContaining(original.map((card) => expect.objectContaining({
      question_type: card.type,
      question_text: card.front,
      correct_answer: card.back,
      explanation: card.details,
      options: card.options,
      tags: expect.arrayContaining(["anki::Course_323", "course::Course_323", "cells"]),
    }))));

    await expect(saveAnkiImport(author, originalNote, parsed.cards)).resolves.toEqual({ added: 0, duplicates: 3 });
    await expect(saveAnkiImport(student, originalNote, parsed.cards)).rejects.toMatchObject({ statusCode: 404 });
    const concurrent = await Promise.all([
      saveAnkiImport(student, destination, parsed.cards),
      saveAnkiImport(student, destination, parsed.cards),
    ]);
    expect(concurrent).toEqual(expect.arrayContaining([{ added: 3, duplicates: 0 }, { added: 0, duplicates: 3 }]));
    const owned = await fixture`
      SELECT qc.state, qc.reps
      FROM app.quiz_cards qc JOIN app.quiz_questions q ON q.id = qc.question_id
      WHERE qc.user_id = ${student} AND q.note_id = ${destination}
    `;
    expect(owned).toEqual(Array.from({ length: 3 }, () => ({ state: "new", reps: 0 })));

    await fixture`UPDATE app.quiz_cards SET state = 'review', reps = 9 WHERE user_id = ${student}`;
    const again = await loadAnkiExport(student, { noteId: destination });
    const repacked = await importAnkiPackage(await exportAnkiPackage(again.name, again.cards));
    await expect(saveAnkiImport(student, destination, repacked.cards)).resolves.toEqual({ added: 0, duplicates: 3 });
    expect(await fixture`SELECT state, reps FROM app.quiz_cards WHERE user_id = ${student}`)
      .toEqual(Array.from({ length: 3 }, () => ({ state: "review", reps: 9 })));
  } finally {
    await fixture`DELETE FROM app.login WHERE user_id IN (${author}, ${student})`;
  }
});

it("rejects archives with traversal paths or non-SQLite collections", async () => {
  const collection = strToU8("invalid");
  await expect(importAnkiPackage(zipSync({ "collection.anki2": collection, "../collection.anki2": collection })))
    .rejects.toMatchObject({ reason: "invalid" });
  await expect(importAnkiPackage(zipSync({ "collection.anki2": collection })))
    .rejects.toMatchObject({ reason: "invalid" });
});

it("hides a shared cloze deletion on every card it names", () => {
  const text = "{{c1,2::Mitochondria}} make {{c2::ATP}}.";
  expect(importAnkiFields(text, "cloze", 0)).toMatchObject({
    question_text: "[…] make ATP.", correct_answer: "Mitochondria",
  });
  expect(importAnkiFields(text, "cloze", 1)).toMatchObject({
    question_text: "[…] make […].", correct_answer: "Mitochondria\nATP",
  });
});
