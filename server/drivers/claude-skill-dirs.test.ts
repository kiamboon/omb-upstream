// A Skills Library skill lives under the data folder, outside the turn's working folder, so Claude Code was refused
// Read on its own enabled skill's SKILL.md. The turn adds those skill folders with --add-dir and denies Edit and Write
// in them, so Claude may read an enabled skill and change none of them.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

import { useClaudeTurns } from "../testing/claude-driver-turns.ts";

const skillFile = (root: string, name: string): string => {
  const folder = join(root, "skills-library", "skills", name);
  mkdirSync(folder, { recursive: true });
  const file = join(folder, "SKILL.md");
  writeFileSync(file, `---\nname: ${name}\ndescription: Fixture skill.\n---\n\nDo the thing.\n`);
  return file;
};

describe("ClaudeDriver skill folders (fake CLI)", () => {
  const fx = useClaudeTurns();

  it("adds the enabled skills' own folders and denies writing in them", async () => {
    await fx.create();
    const dump = join(fx.scratch, "skill-dirs.json");
    process.env.FAKE_CLAUDE_DUMP = dump;
    const alpha = skillFile(fx.scratch, "alpha");
    const beta = skillFile(fx.scratch, "beta");

    await fx.instance.adapter.sendTurn({ threadId: "t-skill-dirs", text: "hi", skillFiles: [alpha, beta, alpha] });
    await fx.recorder.until((e) => e.type === "turn.completed");

    const seen = JSON.parse(readFileSync(dump, "utf8")) as { argv: string[] };
    const added = seen.argv.flatMap((arg, index) => seen.argv[index - 1] === "--add-dir" ? [arg] : []);
    expect(added).toEqual([dirname(alpha), dirname(beta)]);
    const denied = seen.argv.flatMap((arg, index) => seen.argv[index - 1] === "--disallowedTools" ? arg.split(",") : []);
    for (const folder of [dirname(alpha), dirname(beta)]) {
      // Claude Code 2.1.284 spells an absolute path with two slashes and then the path without its own leading one,
      // the same as the driver's `Read(//proc/**)`. A third slash denies nothing, so the count is the assertion.
      const spelt = `//${folder.replace(/^\//, "")}`;
      expect(denied).toContain(`Edit(${spelt}/**)`);
      expect(denied).toContain(`Write(${spelt}/**)`);
    }
    expect(denied.filter((rule) => rule.includes("///"))).toEqual([]);
  });

  it("gives a confined turn none of them", async () => {
    await fx.create(undefined, { FAKE_CLAUDE_VERSION: "2.1.284" });
    const dump = join(fx.scratch, "skill-dirs-confined.json");
    process.env.FAKE_CLAUDE_DUMP = dump;
    const alpha = skillFile(fx.scratch, "alpha");

    await fx.instance.adapter.sendTurn({ threadId: "t-skill-dirs-guest", text: "hi", skillFiles: [alpha], guestConfined: true, approvalMode: "ask" });
    await fx.recorder.until((e) => e.type === "turn.completed");

    const seen = JSON.parse(readFileSync(dump, "utf8")) as { argv: string[] };
    expect(seen.argv).not.toContain("--add-dir");
    const denied = seen.argv.flatMap((arg, index) => seen.argv[index - 1] === "--disallowedTools" ? arg.split(",") : []);
    expect(denied.some((rule) => rule.includes("skills-library"))).toBe(false);
  });
});
