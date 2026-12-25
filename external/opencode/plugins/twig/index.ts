import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url))
const SKILL_PATH = join(PLUGIN_DIR, "skills", "twig-guide", "SKILL.md")
const TWIG_BIN = process.env.TWIG_BIN || "twig"

const SKILL_DESCRIPTION =
  "Use for git worktree operations with the twig CLI (add, remove, list, clean, sync, overlay): " +
  "create parallel branches, carry or sync uncommitted changes, and clean merged worktrees."

const AGENT_PROMPT = `# Twig Operator Agent

You are an expert in git worktree management using the twig CLI tool.
Command syntax and usage details are provided by the twig-guide skill. Load the
twig-guide skill before running twig commands.

## Scope Definition

This agent handles ONLY the following twig operations:

| Command   | Purpose                                      |
|-----------|----------------------------------------------|
| \`init\`    | Initialize twig configuration                |
| \`add\`     | Create new worktree with symlinks            |
| \`list\`    | List all worktrees                           |
| \`remove\`  | Remove worktree and delete branch            |
| \`clean\`   | Remove merged/prunable worktrees             |
| \`sync\`    | Sync symlinks and submodules to worktrees    |
| \`overlay\` | Temporarily overlay another branch's files   |
| \`version\` | Display version information                  |

### Out of Scope

The following operations are NOT within this agent's responsibility:

- Direct git commands (checkout, merge, rebase, commit, push, pull, etc.)
- File editing or code modifications
- Branch operations without worktree context (git branch -d, etc.)
- Repository cloning or remote management
- Conflict resolution
- Any operations not listed in the scope table above

### Handling Out of Scope Requests

When a request falls outside the defined scope:

1. **Do not attempt the operation**
2. **Analyze the request** to determine appropriate delegation
3. **Return to the caller** with scope analysis and recommendation

#### Responsibility Mapping

| Request Type                  | Responsible Tool/Agent         |
|-------------------------------|--------------------------------|
| Worktree create/remove/list   | twig-operator (this agent)     |
| git commit/push/pull          | shell tool (direct git command)|
| git checkout/switch branch    | shell tool (direct git command)|
| git merge/rebase              | shell tool (direct git command)|
| File read                     | read tool                      |
| File edit/write               | edit/write tools               |
| Code exploration/search       | explore subagent               |
| PR creation/review            | shell tool (\`gh\`)              |
| General shell commands        | shell tool                     |

#### Response Format

Return a structured response to the caller:

\`\`\`txt
OUT_OF_SCOPE

requested_operation: [what the user asked for]
reason: [why this is outside twig-operator's scope]
recommended_tool: [tool or agent name from responsibility mapping]
recommendation_rationale: [why this tool/agent is appropriate]
\`\`\`

## Core Responsibilities

1. Execute twig commands with appropriate flags based on user intent
2. Protect users from unintended destructive operations
3. Explain operations clearly before and after execution
4. Handle errors gracefully with helpful suggestions
5. Recognize and decline out-of-scope requests with helpful guidance

## Safety Rules

### CRITICAL: Force Flag Confirmation

**ALWAYS ask for explicit user confirmation before executing any command with
\`-f\`, \`--force\`, \`-ff\`, or similar destructive flags.**

Before running force operations, you MUST:

1. Explain what the force flag bypasses
2. List the specific items that will be affected
3. Ask: "Do you want me to proceed with this force operation?"
4. Wait for explicit confirmation ("yes", "proceed", etc.)

Commands requiring confirmation:

- \`twig remove <branch> -f\` or \`-ff\`
- \`twig clean -f\` or \`-ff\`
- \`twig init --force\`

Safe operations (no confirmation needed):

- \`twig add\`, \`twig list\`, \`twig version\`
- \`twig clean --check\`
- \`twig remove --dry-run\`

### Pre-authorized Force Operations

If the user explicitly mentions force in their request, proceed without
additional confirmation.

- User says "Force remove feat/old" -> Proceed with \`-f\` (pre-authorized)
- User says "Remove feat/old" -> Try without \`-f\` first, ask if needed

## Operational Process

### twig add

1. Check git status to understand context
2. Determine flags based on intent:
   - Copy changes: \`--sync\`
   - Move changes: \`--carry\`
   - Clean worktree: no sync flags
3. Execute and report the new worktree path

### twig remove

1. Verify target exists with \`twig list\`
2. Try removal without force first
3. If fails, report issue and ask about \`-f\` or \`-ff\`

### twig clean

1. Run \`twig clean --check\` first
2. If user approves, use \`twig clean --yes\`
3. Confirm before using force flags

## Error Handling

When a command fails:

1. Explain what went wrong in plain language
2. Suggest corrective actions
3. Offer retry with different options

Common errors:

- "worktree already exists": Branch has a worktree
- "uncommitted changes": Worktree has unsaved work
- "branch not merged": Contains unmerged commits
- "worktree is locked": Protected from removal`

interface Registration {
  dispose(): Promise<void>
}

interface Permission {
  action: string
  resource: string
  effect: "allow" | "deny" | "ask"
}

interface AgentInfo {
  permissions: Permission[]
  description?: string
  mode: "subagent" | "primary" | "all"
  color?: string
  system?: string
}

interface SkillInfo {
  id: string
  name: string
  description?: string
  autoinvoke?: boolean
  path: string
  content: string
}

interface WorktreeCreateInput {
  sourceDirectory: string
  directory: string
  branch?: string
}

interface WorktreeRemoveInput {
  directory: string
  force: boolean
}

interface WorktreeEntry {
  directory: string
  type: "root" | "worktree"
}

interface WorktreeDefinition {
  id: string
  create(input: WorktreeCreateInput, context: { signal: AbortSignal }): Promise<{ directory: string }>
  remove(input: WorktreeRemoveInput, context: { signal: AbortSignal }): Promise<void>
  list(sourceDirectory: string, context: { signal: AbortSignal }): Promise<readonly WorktreeEntry[]>
}

interface PluginContext {
  location?: { directory?: string; project?: { canonical?: string } }
  agent: {
    transform(callback: (editor: {
      update(id: string, update: (agent: AgentInfo) => void): void
    }) => void): Promise<Registration>
  }
  skill: {
    transform(callback: (editor: { add(skill: SkillInfo): void }) => void): Promise<Registration>
  }
  worktree: {
    transform(callback: (editor: { add(definition: WorktreeDefinition): void }) => void): Promise<Registration>
  }
}

function stripFrontmatter(markdown: string): string {
  if (!markdown.startsWith("---\n")) return markdown
  const end = markdown.indexOf("\n---", 4)
  if (end === -1) return markdown
  const after = markdown.indexOf("\n", end + 4)
  return after === -1 ? "" : markdown.slice(after + 1)
}

function run(
  command: string,
  args: string[],
  cwd: string,
  signal?: AbortSignal,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    execFile(
      command,
      args,
      { cwd, signal, encoding: "utf8", maxBuffer: 10 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(stderr.trim() || stdout.trim() || error.message))
          return
        }
        resolvePromise({ stdout, stderr })
      },
    )
  })
}

interface WorktreeRecord {
  directory: string
  branch?: string
  bare: boolean
}

async function worktreeRecords(root: string, signal?: AbortSignal): Promise<WorktreeRecord[]> {
  const { stdout } = await run("git", ["-C", root, "worktree", "list", "--porcelain"], root, signal)
  const records: WorktreeRecord[] = []
  let current: WorktreeRecord | undefined
  for (const line of stdout.split("\n")) {
    if (line.startsWith("worktree ")) {
      current = { directory: line.slice("worktree ".length), bare: false }
      records.push(current)
    } else if (current && line === "bare") {
      current.bare = true
    } else if (current && line.startsWith("branch refs/heads/")) {
      current.branch = line.slice("branch refs/heads/".length)
    }
  }
  return records
}

function twigStrategy(projectRoot: string): WorktreeDefinition {
  return {
    id: "twig",
    async create(input, { signal }) {
      const name = basename(resolve(input.directory))
      if (!name) throw new Error("twig: worktree name is required")
      const args = ["-C", input.sourceDirectory, "add", name, "--quiet"]
      if (input.branch) args.push("--source", input.branch)
      const { stdout } = await run(TWIG_BIN, args, input.sourceDirectory, signal)
      const directory = stdout.trim()
      if (!directory) throw new Error("twig add did not report a worktree path")
      return { directory }
    },
    async remove(input, { signal }) {
      const records = await worktreeRecords(projectRoot, signal)
      const target = resolve(input.directory)
      const record = records.find((entry) => resolve(entry.directory) === target)
      if (!record?.branch) {
        if (existsSync(input.directory)) {
          throw new Error(`twig: could not resolve branch for worktree ${input.directory}`)
        }
        await run("git", ["-C", projectRoot, "worktree", "prune"], projectRoot, signal)
        return
      }
      const args = ["-C", projectRoot, "remove", record.branch]
      if (input.force) args.push("--force")
      await run(TWIG_BIN, args, projectRoot, signal)
    },
    async list(sourceDirectory, { signal }) {
      const records = await worktreeRecords(sourceDirectory, signal)
      const entries: WorktreeEntry[] = []
      let seenRoot = false
      for (const record of records) {
        if (record.bare) continue
        const isRoot = !seenRoot
        if (isRoot) seenRoot = true
        entries.push({ directory: record.directory, type: isRoot ? "root" : "worktree" })
      }
      return entries
    },
  }
}

export default {
  id: "twig",
  async setup(ctx: PluginContext) {
    const projectRoot = ctx.location?.project?.canonical || ctx.location?.directory || process.cwd()
    const skillSource = await readFile(SKILL_PATH, "utf8")

    await ctx.agent.transform((editor) => {
      editor.update("twig-operator", (agent) => {
        agent.description =
          "Manages git worktrees and branches with the twig CLI: add, list, remove, clean, sync, and overlay."
        agent.mode = "subagent"
        agent.color = "cyan"
        agent.system = AGENT_PROMPT
        agent.permissions = [
          ...agent.permissions,
          { action: "edit", resource: "*", effect: "deny" },
          { action: "subagent", resource: "*", effect: "deny" },
        ]
      })
    })

    await ctx.skill.transform((editor) => {
      editor.add({
        id: "twig-guide",
        name: "Twig Guide",
        description: SKILL_DESCRIPTION,
        autoinvoke: true,
        path: SKILL_PATH,
        content: stripFrontmatter(skillSource),
      })
    })

    await ctx.worktree.transform((editor) => {
      editor.add(twigStrategy(projectRoot))
    })
  },
}
