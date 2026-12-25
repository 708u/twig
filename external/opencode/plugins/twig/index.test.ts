import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { after, before, test } from "node:test"

const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(PLUGIN_DIR, "../../../..")

let plugin: {
  id: string
  setup(ctx: any): Promise<void>
}
let tmp: string

function mockContext(projectRoot: string) {
  const state: { agents: Record<string, any>; skills: Record<string, any>; strategy?: any } = {
    agents: {},
    skills: {},
  }
  const ctx = {
    location: { directory: projectRoot, project: { canonical: projectRoot } },
    agent: {
      async transform(callback: (editor: any) => void) {
        callback({
          update(id: string, update: (agent: any) => void) {
            const agent = { permissions: [{ action: "*", resource: "*", effect: "allow" }] }
            update(agent)
            state.agents[id] = agent
          },
        })
        return { dispose: async () => {} }
      },
    },
    skill: {
      async transform(callback: (editor: any) => void) {
        callback({ add(skill: any) { state.skills[skill.id] = skill } })
        return { dispose: async () => {} }
      },
    },
    worktree: {
      async transform(callback: (editor: any) => void) {
        callback({ add(definition: any) { state.strategy = definition } })
        return { dispose: async () => {} }
      },
    },
  }
  return { ctx, state }
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim()
}

before(async () => {
  tmp = mkdtempSync(join(tmpdir(), "opencode-twig-"))
  const bin = join(tmp, "twig")
  execFileSync("go", ["build", "-o", bin, "./cmd/twig"], { cwd: REPO_ROOT, stdio: "pipe" })
  process.env.TWIG_BIN = bin
  plugin = (await import("./index.ts")).default
})

after(() => {
  rmSync(tmp, { recursive: true, force: true })
})

test("registers twig-operator agent, twig-guide skill, and twig worktree strategy", async () => {
  const { ctx, state } = mockContext(tmp)
  await plugin.setup(ctx)

  assert.equal(plugin.id, "twig")
  const agent = state.agents["twig-operator"]
  assert.equal(agent.mode, "subagent")
  assert.match(agent.system, /twig add/)
  assert.deepEqual(agent.permissions.slice(0, 1), [{ action: "*", resource: "*", effect: "allow" }])
  assert.ok(agent.permissions.some((rule: any) => rule.action === "edit" && rule.effect === "deny"))
  assert.ok(agent.permissions.some((rule: any) => rule.action === "subagent" && rule.effect === "deny"))

  const skill = state.skills["twig-guide"]
  assert.ok(skill)
  assert.ok(!skill.content.startsWith("---"))
  assert.match(skill.content, /# twig CLI Guide/)
  assert.ok(existsSync(skill.path))
  assert.ok(existsSync(join(dirname(skill.path), "references", "commands", "add.md")))

  assert.equal(state.strategy.id, "twig")
})

test("worktree strategy delegates create, list, and force remove to twig", async () => {
  const repo = join(tmp, "repo")
  const worktrees = join(tmp, "worktrees")
  mkdirSync(repo)
  git(repo, "init", "-q")
  git(repo, "config", "user.email", "test@example.com")
  git(repo, "config", "user.name", "Test")
  writeFileSync(join(repo, "README.md"), "hello\n")
  git(repo, "add", "README.md")
  git(repo, "commit", "-qm", "init")
  const defaultBranch = git(repo, "symbolic-ref", "--short", "HEAD")
  mkdirSync(join(repo, ".twig"))
  writeFileSync(
    join(repo, ".twig", "settings.toml"),
    `default_source = "${defaultBranch}"\nworktree_destination_base_dir = "${worktrees}"\nsymlinks = []\n`,
  )

  const { ctx, state } = mockContext(repo)
  await plugin.setup(ctx)
  const strategy = state.strategy
  const signal = new AbortController().signal

  const created = await strategy.create(
    { sourceDirectory: repo, directory: join(worktrees, "feat-test") },
    { signal },
  )
  assert.equal(created.directory, join(worktrees, "feat-test"))
  assert.ok(existsSync(created.directory))
  assert.equal(git(created.directory, "rev-parse", "--abbrev-ref", "HEAD"), "feat-test")

  const entries = await strategy.list(repo, { signal })
  assert.deepEqual(entries, [
    { directory: repo, type: "root" },
    { directory: created.directory, type: "worktree" },
  ])

  writeFileSync(join(created.directory, "dirty.txt"), "uncommitted\n")
  await assert.rejects(strategy.remove({ directory: created.directory, force: false }, { signal }), /uncommitted|changes/i)
  assert.ok(existsSync(created.directory))

  await strategy.remove({ directory: created.directory, force: true }, { signal })
  assert.ok(!existsSync(created.directory))
  assert.ok(!git(repo, "branch", "--list", "feat-test"))
})
