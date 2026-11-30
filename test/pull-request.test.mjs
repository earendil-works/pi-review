import assert from "node:assert/strict";
import test from "node:test";
import registerReview from "../review.ts";

const url = "https://github.com/upstream/project/pull/42";
const baseOid = "a".repeat(40);
const mergeBase = "b".repeat(40);

async function review(args, baseAvailable = true) {
	const commands = new Map();
	const calls = [];
	let prompt;
	registerReview({
		on() {},
		registerCommand(name, command) { commands.set(name, command); },
		sendUserMessage(message) { prompt = message; },
		async exec(program, argv) {
			calls.push([program, ...argv]);
			const [verb, action, ref] = argv;
			let stdout = "";
			let code = 0;
			if (program === "gh" && verb === "pr" && action === "view") {
				const local = ref === "42";
				stdout = JSON.stringify({
					number: 42, url: local ? "https://github.com/local/project/pull/42" : url,
					title: local ? "Local change" : "Upstream change", baseRefName: "main", baseRefOid: baseOid, headRefName: "feature",
				});
			} else if (program === "git" && verb === "merge-base") {
				code = baseAvailable ? 0 : 1;
				stdout = baseAvailable ? mergeBase : "";
			}
			return { stdout, stderr: "", code };
		},
	});
	await commands.get("review").handler(args, {
		cwd: process.cwd(),
		hasUI: true,
		ui: { notify() {}, select: async () => "Current session", custom: async () => undefined },
		sessionManager: { getEntries: () => [{ type: "message" }] },
	});
	return { calls, prompt };
}

test("a PR URL selects the requested repository for metadata, checkout, and comparison", async () => {
	const { calls, prompt } = await review(`pr ${url}`);
	const prCalls = calls.filter(([program, verb]) => program === "gh" && verb === "pr");
	assert.deepEqual(prCalls.map(([, , action, ref]) => [action, ref]), [["view", url], ["checkout", url]]);
	assert.ok(calls.some(([program, verb, head, base]) => program === "git" && verb === "merge-base" && head === "HEAD" && base === baseOid));
	assert.match(prompt, /Upstream change/);
	assert.ok(prompt.includes(url));
	assert.ok(prompt.includes(`git diff ${mergeBase}`));
});

test("the review uses the requested PR diff if its base commit is unavailable locally", async () => {
	const { prompt } = await review(`pr ${url}/files`, false);
	assert.ok(prompt.includes(`gh pr diff ${url}`));
});

test("numeric shorthand resolves against the current repository", async () => {
	for (const args of ["pr 42", "pr #42", "#42"]) {
		const { calls, prompt } = await review(args);
		assert.ok(calls.some(([program, verb, action, ref]) => program === "gh" && verb === "pr" && action === "view" && ref === "42"));
		assert.match(prompt, /Local change/);
	}
});

test("a malformed number cannot check out a different PR", async () => {
	const { calls, prompt } = await review("pr 42oops");
	assert.ok(!calls.some(([program, verb]) => program === "gh" && verb === "pr"));
	assert.equal(prompt, undefined);
});
