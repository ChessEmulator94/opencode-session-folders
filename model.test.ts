import assert from "node:assert/strict"
import { test } from "node:test"
import { assign, branchGroup, byUpdatedDay, groupNameError, removeGroup, sections, ungrouped, type State } from "./model.ts"

test("date sections use the last-updated day and share one Today heading", () => {
  const today = new Date(2026, 10, 27, 16)
  const yesterday = new Date(2026, 10, 26, 23)
  const sessions = [
    { id: "first", title: "First", repo: "web-app", updatedAt: today.valueOf() },
    { id: "second", title: "Second", repo: "api-server", updatedAt: new Date(2026, 10, 27, 10).valueOf() },
    { id: "third", title: "Third", repo: "web-app", updatedAt: yesterday.valueOf() },
  ]
  assert.deepEqual(byUpdatedDay(sessions, today.toDateString()), [
    { title: "Today", sessions: sessions.slice(0, 2) },
    { title: yesterday.toDateString(), sessions: sessions.slice(2) },
  ])
})

test("branch groups keep the same branch name in different repositories separate", () => {
  const state: State = { groups: [], assignments: {} }
  const web = branchGroup("web", "main", "web-app")
  const api = branchGroup("api", "main", "api-server")
  assign(state, "first", web)
  assign(state, "second", web)
  assign(state, "third", api)
  assert.notEqual(web.id, api.id)
  assert.deepEqual(state.groups, [web, api])
  assert.equal(state.assignments.second, web.id)
})

test("one named group can hold sessions from different repos, using stable session IDs", () => {
  const state: State = { groups: [], assignments: {} }
  const release = { id: "named:release", name: "Release prep" }
  const sessions = [
    { id: "first", title: "Renamed review", repo: "web-app" },
    { id: "second", title: "Smoke tests", repo: "api-server" },
  ]
  assign(state, "first", release)
  assign(state, "second", release)
  assert.deepEqual(sections(state, sessions, "release")[0].sessions, sessions)
  assert.deepEqual(sections(state, sessions, "smoke")[0].sessions, [sessions[1]])
  assert.ok(groupNameError(state, "RELEASE PREP"))
  assert.ok(groupNameError(state, "Ungrouped"))
  assign(state, "second", null)
  assert.equal(sections(state, sessions, "smoke")[0].group.id, ungrouped)
  assert.deepEqual(sections(state, sessions, "no match"), [])
})

test("groups are ordered by their newest session update, including Ungrouped", () => {
  const groups = [
    { id: "empty", name: "Empty" },
    { id: "older", name: "Older" },
    { id: "recent", name: "Recent" },
  ]
  const state: State = { groups, assignments: { first: "recent", second: "older", third: "recent" } }
  const sessions = [
    { id: "first", title: "Match", repo: "repo", updatedAt: 10 },
    { id: "second", title: "Match", repo: "repo", updatedAt: 30 },
    { id: "third", title: "Other", repo: "repo", updatedAt: 50 },
    { id: "fourth", title: "Match", repo: "repo", updatedAt: 40 },
  ]
  assert.deepEqual(sections(state, sessions, "").map(({ group }) => group.id), ["recent", ungrouped, "older", "empty"])
  assert.deepEqual(sections(state, sessions, "match").map(({ group }) => group.id), ["recent", ungrouped, "older"])
  assert.deepEqual(state.groups.map(({ id }) => id), ["empty", "older", "recent"])
})

test("deleting a group clears all its assignments, including sessions outside the picker", () => {
  const group = branchGroup("web", "main", "web-app")
  const other = branchGroup("api", "main", "api-server")
  const session = { id: "visible", title: "Review", repo: "web-app" }
  const state: State = { groups: [group, other], assignments: { visible: group.id, archived: group.id, unrelated: other.id } }

  removeGroup(state, group.id)

  assert.deepEqual(state.groups, [other])
  assert.deepEqual(state.assignments, { unrelated: other.id })
  assert.deepEqual(sections(state, [session], "").find(({ group }) => group.id === ungrouped)?.sessions, [session])
})

test("deleting an empty group frees its name without affecting Ungrouped", () => {
  const empty = { id: "named:empty", name: "Empty" }
  const state: State = { groups: [empty], assignments: {} }

  removeGroup(state, empty.id)
  assert.equal(groupNameError(state, empty.name), undefined)
  assert.deepEqual(sections(state, [], "").map(({ group }) => group.id), [ungrouped])
})

test("sessions in a group are listed newest first, whatever order they load in", () => {
  const sessions = [
    { id: "old", title: "Old", repo: "repo", updatedAt: 10 },
    { id: "unknown", title: "Unknown", repo: "repo" },
    { id: "new", title: "New", repo: "repo", updatedAt: 30 },
    { id: "middle", title: "Middle", repo: "repo", updatedAt: 20 },
  ]
  const [group] = sections({ groups: [], assignments: {} }, sessions, "")
  assert.deepEqual(group.sessions.map(({ id }) => id), ["new", "middle", "old", "unknown"])
  assert.equal(sessions[0].id, "old")
})
