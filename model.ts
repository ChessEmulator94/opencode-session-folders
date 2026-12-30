export const ungrouped = "ungrouped"

export type Group = { id: string; name: string; repo?: string }
export type State = { groups: Group[]; assignments: Record<string, string>; showDates?: boolean }
export type Session = { id: string; title: string; repo: string; updatedAt?: number }

export function byUpdatedDay(sessions: readonly Session[], today = new Date().toDateString()) {
  const days = new Map<string | undefined, Session[]>()
  for (const session of sessions) {
    const day = session.updatedAt === undefined ? undefined : new Date(session.updatedAt).toDateString()
    const entries = days.get(day)
    if (entries) entries.push(session)
    else days.set(day, [session])
  }
  return [...days].map(([day, sessions]) => ({ title: day === today ? "Today" : day, sessions }))
}

export function branchGroup(project: string, branch: string, repo: string): Group {
  return { id: `branch:${JSON.stringify([project, branch])}`, name: branch, repo }
}

export function singleLine(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f]+/g, " ").trim()
}

export function groupNameError(state: State, name: string): string | undefined {
  if (!name) return "Enter a group name."
  if (name.toLowerCase() === ungrouped) return "Ungrouped is reserved for sessions without a group."
  if (state.groups.some((group) => group.name.toLowerCase() === name.toLowerCase())) return "That group already exists."
}

export function assign(state: State, sessionID: string, group: Group | null): void {
  if (!group) {
    delete state.assignments[sessionID]
    return
  }
  if (!state.groups.some((existing) => existing.id === group.id)) {
    if (!group.repo) {
      const error = groupNameError(state, group.name)
      if (error) throw new Error(error)
    }
    state.groups.push(group)
  }
  state.assignments[sessionID] = group.id
}

export function removeGroup(state: State, id: string): void {
  if (id === ungrouped) return
  state.groups = state.groups.filter((group) => group.id !== id)
  for (const [sessionID, groupID] of Object.entries(state.assignments)) {
    if (groupID === id) delete state.assignments[sessionID]
  }
}

export function sections(state: State, sessions: readonly Session[], query: string) {
  const search = query.trim().toLowerCase()
  const groups = [...state.groups, { id: ungrouped, name: "Ungrouped" }]
  const buckets = groups.map((group) => ({ group, sessions: [] as Session[], updatedAt: -Infinity }))
  const members = new Map(buckets.map((bucket) => [bucket.group.id, bucket]))
  const newestFirst = [...sessions].sort((a, b) => (b.updatedAt ?? -Infinity) - (a.updatedAt ?? -Infinity) || 0)
  for (const session of newestFirst) {
    const bucket = members.get(state.assignments[session.id]) ?? members.get(ungrouped)!
    bucket.sessions.push(session)
  }
  for (const bucket of buckets) bucket.updatedAt = bucket.sessions[0]?.updatedAt ?? -Infinity
  buckets.sort((a, b) => a.updatedAt === b.updatedAt ? 0 : b.updatedAt - a.updatedAt)
  return buckets.flatMap(({ group, sessions: all }) => {
    if (!search || `${group.name} ${group.repo ?? ""}`.toLowerCase().includes(search)) {
      return [{ group, sessions: all }]
    }
    const matches = all.filter((session) => `${session.title} ${session.repo}`.toLowerCase().includes(search))
    return matches.length ? [{ group, sessions: matches }] : []
  })
}
