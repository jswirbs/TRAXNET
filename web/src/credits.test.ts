import assert from "node:assert/strict";
import { test } from "node:test";
import type { CompanyCredit, Credit, Track } from "../../shared/types";
import { creditLines } from "./credits";

const tracks: Track[] = [
  { position: "A1", title: "Built In Waves", duration: "5:08", artists: [] },
  { position: "A2", title: "Night", duration: "4:00", artists: [] },
];

test("release credits skip the main artist and keep companies after the people", () => {
  const lines = creditLines({
    type: "release",
    credits: [
      credit({ id: 1, name: "Mor Elian", role: "Main" }),
      credit({ id: 0, name: "Atact Design & Illustration", role: "Artwork By" }),
      credit({ id: 2, name: "Ruy Mariné", anv: "Ruy", role: "Mastered By" }),
      credit({ id: 3, name: "Rhyw", role: "Producer [Additional Production], Mixed By" }),
    ],
    companies: [
      company({ id: 9, name: "One Eye Witness", entityType: "Distributed By" }),
      company({ id: 8, name: "Dubplates & Mastering", entityType: "Mastered At", catno: "none" }),
    ],
    tracklist: tracks,
  });
  assert.deepEqual(
    lines.map((line) => ({ kind: line.kind, role: line.role, name: line.name, note: line.note, entity: line.entity, id: line.id, breakBefore: line.breakBefore })),
    [
      { kind: "person", role: "Artwork By", name: "Atact Design & Illustration", note: null, entity: null, id: 0, breakBefore: false },
      { kind: "person", role: "Mastered By", name: "Ruy", note: null, entity: "artist", id: 2, breakBefore: false },
      { kind: "person", role: "Producer [Additional Production], Mixed By", name: "Rhyw", note: null, entity: "artist", id: 3, breakBefore: false },
      { kind: "company", role: "Distributed By", name: "One Eye Witness", note: null, entity: "label", id: 9, breakBefore: true },
      { kind: "company", role: "Mastered At", name: "Dubplates & Mastering", note: null, entity: "label", id: 8, breakBefore: false },
    ],
  );
});

test("a track credit carries its position", () => {
  const lines = creditLines({
    type: "release",
    credits: [credit({ id: 4, name: "Aurora", role: "Remix", scope: "track", track: "Night" })],
    companies: [],
    tracklist: tracks,
  });
  assert.equal(lines.length, 1);
  assert.equal(lines[0]?.note, "A2 Night");
  assert.equal(lines[0]?.role, "Remix");
});

test("a main artist alone does not open a credits block", () => {
  const lines = creditLines({
    type: "release",
    credits: [credit({ id: 1, name: "Mor Elian", role: "Main" })],
    companies: [],
    tracklist: tracks,
  });
  assert.deepEqual(lines, []);
});

test("artists and labels have no credit lines", () => {
  assert.deepEqual(creditLines({ type: "artist", credits: [credit({ id: 1, name: "Mor Elian", role: "Main" })], companies: [], tracklist: [] }), []);
});

function credit(partial: Partial<Credit> & Pick<Credit, "id" | "name" | "role">): Credit {
  return { anv: "", scope: "release", ...partial };
}

function company(partial: Partial<CompanyCredit> & Pick<CompanyCredit, "id" | "name" | "entityType">): CompanyCredit {
  return { catno: "", ...partial };
}
