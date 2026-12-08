// The forecast at an event's place: the widget finds the town in the place, asks Open-Meteo's
// geocoding for it with the town's name only, and shows the forecast there.
import { expect, test } from "@playwright/test";
import { fakeEvaCalendar, fakeWeather, open, testToday } from "./helpers.js";

test.use({ viewport: { width: 1280, height: 800 } });

const tooltip = (page) => page.locator(".tooltip");
const geocoded = (requests) =>
  requests.filter((url) => url.hostname === "geocoding-api.open-meteo.com").map((url) => url.searchParams.get("name"));

const match = {
  id: "match",
  calendarId: "home",
  title: "Football match",
  startAt: "2026-03-12T15:00:00+00:00",
  endAt: "2026-03-12T17:00:00+00:00",
  place: "Stadium, 10 Avenue Simone Veil, 69150 Décines-Charpieu, France",
  link: null,
  description: null,
  project: null,
};

test("a timed event at a town shows the forecast there, in its details, its chart and the readout", async ({
  page,
}) => {
  const requests = await fakeWeather(page, {
    places: { "Décines-Charpieu": { latitude: 45.7686, longitude: 4.9806 } },
  });
  await fakeEvaCalendar(page, {
    calendars: [{ id: "home", name: "Home", color: "#0b8043", primary: true }],
    events: [match],
  });
  await open(page, "xlarge");
  const node = page.locator(".event", { hasText: "Football match" });
  await node.hover();
  await expect(tooltip(page).locator(".weather-where")).toHaveText("At Décines-Charpieu");
  // The made-up forecast there is 10° warmer than at the person's location.
  await expect(tooltip(page).locator(".weather-degrees")).toHaveText(/^2\d°–2\d°$/);
  await expect(page.locator(".readout-temperature")).toHaveText(/^2\d°$/);
  const during = page.locator(".day-head").nth(1).locator(".chart-event-weather .chart-temperature");
  const home = page.locator(".day-head").nth(1).locator(".chart > .chart-temperature");
  expect(await during.getAttribute("points")).not.toBe(await home.getAttribute("points"));
  // Only the town's name leaves the device, and the forecast there asks for two decimals.
  expect(geocoded(requests)).toEqual(["Décines-Charpieu"]);
  const there = requests.filter((url) => url.hostname === "api.open-meteo.com" && !url.searchParams.has("current"));
  expect(there.map((url) => url.searchParams.get("latitude"))).toEqual(["45.77"]);
  expect(there[0].searchParams.get("timezone")).toBe("UTC");
});

test("an all-day event of the mock calendar shows the forecast of its town", async ({ page }) => {
  await fakeWeather(page, { places: { Nice: { latitude: 43.7034, longitude: 7.2663 } } });
  await open(page, "xlarge");
  await page.locator(".all-day-event", { hasText: "Trip to the coast" }).hover();
  await expect(tooltip(page).locator(".weather-where")).toHaveText("At Nice");
  await expect(tooltip(page).locator(".weather-degrees")).toHaveText("19°–28°");
});

test("a place with no town found keeps the forecast of the person's location", async ({ page }) => {
  const requests = await fakeWeather(page);
  await fakeEvaCalendar(page, {
    calendars: [{ id: "home", name: "Home", color: "#0b8043", primary: true }],
    events: [
      match,
      {
        ...match,
        id: "room",
        title: "Meeting",
        startAt: `${testToday}T15:00:00+00:00`,
        endAt: `${testToday}T16:00:00+00:00`,
        place: "Room B",
      },
    ],
  });
  await open(page, "xlarge");
  await page.locator(".event", { hasText: "Football match" }).hover();
  await expect(tooltip(page).locator(".weather-where")).toHaveText("At your location");
  await expect(tooltip(page).locator(".weather-degrees")).toHaveText(/^1\d°–1\d°$/);
  // A room is no address: the widget never sends it.
  expect(geocoded(requests)).toEqual(["Décines-Charpieu"]);
});
