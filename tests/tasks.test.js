// The tasks of Google Tasks with a due day: the logic of calendar.js for contract 4, in Node.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chatText,
  menuEntries,
  moveExample,
  readEvents,
  readTasks,
  tasksCalendar,
  tasksCalendarId,
  whenParts,
  withTasks,
} from "../calendar.js";

process.env.TZ = "UTC";

const lists = [
  { id: "home", name: "Home" },
  { id: "work", name: "" },
];
const task = (more = {}) => ({
  id: "t1",
  listId: "home",
  title: "Water the plants",
  dueDate: "2026-03-12",
  completed: false,
  completedAt: null,
  notes: "The ones on the balcony.",
  link: "https://tasks.google.com/task/t1",
  ...more,
});

test("a task with a due day reads as a one-day item of the tasks calendar, with its list", () => {
  const [read] = readTasks([task()], lists);
  assert.deepEqual(read, {
    id: "task-t1",
    calendarId: tasksCalendarId,
    title: "Water the plants",
    place: null,
    link: "https://tasks.google.com/task/t1",
    description: "The ones on the balcony.",
    project: null,
    allDay: true,
    date: "2026-03-12",
    endDate: "2026-03-12",
    task: { completed: false, listName: "Home" },
  });
});

test("Eva's null answer stays null, and a task with no due day, a bad link or no title is fixed or dropped", () => {
  assert.equal(readTasks(null, lists), null);
  const read = readTasks(
    [
      task({ id: "a", title: "", link: "javascript:alert(1)", notes: "  ", listId: "work", completed: true }),
      task({ id: "b", dueDate: null }),
      task({ id: "c", dueDate: "12/03/2026" }),
      "not a task",
      task({ id: "d", listId: "gone" }),
    ],
    lists,
  );
  assert.deepEqual(
    read.map((item) => [item.id, item.title, item.link, item.description, item.task]),
    [
      ["task-a", "Untitled task", null, null, { completed: true, listName: null }],
      [
        "task-d",
        "Water the plants",
        "https://tasks.google.com/task/t1",
        "The ones on the balcony.",
        { completed: false, listName: null },
      ],
    ],
  );
});

test("the tasks calendar shows in the legend as Tasks", () => {
  assert.deepEqual(tasksCalendar(), {
    id: tasksCalendarId,
    name: "Tasks",
    color: null,
    primary: false,
    pattern: "solid",
  });
});

test("the demo moves the due day of a mock task as it moves the days of the mock events", () => {
  assert.deepEqual(moveExample([{ id: "t", dueDate: "2026-01-02" }], "2026-01-01", "2026-03-11"), [
    { id: "t", dueDate: "2026-03-12" },
  ]);
});

test("the details of a task say whether it is done, and its due day", () => {
  const [open, done] = readTasks([task(), task({ id: "t2", completed: true })], lists);
  assert.deepEqual(whenParts(open), { time: "To do", day: "Due Thu 12 Mar" });
  assert.deepEqual(whenParts(done), { time: "Done", day: "Due Thu 12 Mar" });
});

test("the menu of a task offers a chat and the task in Google Tasks, and the chat names it as a task", () => {
  const [read] = readTasks([task()], lists);
  assert.deepEqual(
    menuEntries(read, new Set(["chat", "open"])).map((entry) => [entry.kind, entry.label]),
    [
      ["details", "See details"],
      ["chat", "Start a chat about this task"],
      ["google", "See in Google Tasks"],
    ],
  );
  assert.equal(chatText(read), 'Let us talk about my task "Water the plants", due Thu 12 Mar, in my Home list.');
  const [done] = readTasks([task({ completed: true, listId: "nope" })], lists);
  assert.equal(chatText(done), 'Let us talk about my task "Water the plants", due Thu 12 Mar. It is done.');
});

// Google Calendar shows a task with a time as a mirror event, whose description links to the task
// by its web id. The Tasks API id is that web id in base64url, with no padding (guplem/eva#1198).
const mirror = (more = {}) => ({
  id: "mirror",
  calendarId: "work",
  title: "Water the plants",
  startAt: "2026-03-12T18:30:00Z",
  endAt: "2026-03-12T19:00:00Z",
  place: null,
  link: "https://calendar.google.com/calendar/event?eid=abc",
  description:
    "Changes made to the title, description or attachments will not be saved. To make edits, please go to: https://tasks.google.com/task/BCXV8h18mgalFWXi",
  project: null,
  ...more,
});
const timedTask = (more = {}) =>
  task({ id: "QkNYVjhoMThtZ2FsRldYaQ", link: "https://tasks.google.com/task/BCXV8h18mgalFWXi", ...more });

test("a task with a time shows once, at its time, as a task with its link and its notes", () => {
  const merged = withTasks(readEvents([mirror()]), readTasks([timedTask()], lists));
  assert.equal(merged.length, 1);
  const [item] = merged;
  assert.equal(item.id, "task-QkNYVjhoMThtZ2FsRldYaQ");
  assert.equal(item.calendarId, tasksCalendarId);
  assert.equal(item.allDay, false);
  assert.equal(item.start.toISOString(), "2026-03-12T18:30:00.000Z");
  assert.equal(item.end.toISOString(), "2026-03-12T19:00:00.000Z");
  assert.equal(item.link, "https://tasks.google.com/task/BCXV8h18mgalFWXi");
  assert.equal(item.description, "The ones on the balcony.");
  assert.deepEqual(item.task, { completed: false, listName: "Home" });
});

test("a task with only a date stays in the all-day row, and an event that links no known task stays an event", () => {
  const merged = withTasks(
    readEvents([mirror({ description: "Notes: https://tasks.google.com/task/SomeOtherTask" })]),
    readTasks([timedTask()], lists),
  );
  assert.deepEqual(
    merged.map((item) => [item.id, item.allDay]),
    [
      ["task-QkNYVjhoMThtZ2FsRldYaQ", true],
      ["mirror", false],
    ],
  );
});

test("a mirror event of a task with no time drops, and the task stays in the all-day row", () => {
  const merged = withTasks(
    readEvents([mirror({ startAt: undefined, endAt: undefined, date: "2026-03-12" })]),
    readTasks([timedTask()], lists),
  );
  assert.deepEqual(
    merged.map((item) => [item.id, item.allDay, item.date]),
    [["task-QkNYVjhoMThtZ2FsRldYaQ", true, "2026-03-12"]],
  );
});

test("the details, the menu and the chat of a task with a time give its time", () => {
  const [open] = withTasks(readEvents([mirror()]), readTasks([timedTask()], lists));
  assert.deepEqual(whenParts(open), { time: "18:30–19:00", day: "Thu 12 Mar · 30 min · To do" });
  const [done] = withTasks(readEvents([mirror()]), readTasks([timedTask({ completed: true })], lists));
  assert.deepEqual(whenParts(done), { time: "18:30–19:00", day: "Thu 12 Mar · 30 min · Done" });
  assert.deepEqual(
    menuEntries(open, new Set(["chat"])).map((entry) => [entry.kind, entry.label]),
    [
      ["details", "See details"],
      ["chat", "Start a chat about this task"],
      ["google", "See in Google Tasks"],
    ],
  );
  assert.equal(
    chatText(open),
    'Let us talk about my task "Water the plants", due Thu 12 Mar at 18:30, in my Home list.',
  );
});

test("an event on another day that links a known task stays an event, and the task keeps its day", () => {
  const meeting = mirror({
    id: "sync",
    title: "Weekly sync",
    startAt: "2026-03-14T10:00:00Z",
    endAt: "2026-03-14T11:00:00Z",
  });
  const merged = withTasks(readEvents([meeting]), readTasks([timedTask()], lists));
  assert.deepEqual(
    merged.map((item) => [item.id, item.allDay]),
    [
      ["task-QkNYVjhoMThtZ2FsRldYaQ", true],
      ["sync", false],
    ],
  );
});
