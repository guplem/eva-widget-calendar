// The forecast logic of forecast.js, in Node, with no page and no network.
import assert from "node:assert/strict";
import { test } from "node:test";

process.env.TZ = "UTC";
import {
  airQualityOf,
  airQualityUrl,
  chartLayers,
  chartScale,
  cloudCurtain,
  degrees,
  forecastUrl,
  geocodeUrl,
  heightOf,
  hourOf,
  pointOf,
  readForecast,
  rainLevel,
  readPlace,
  sky,
  townNames,
  twilight,
  weatherAt,
  weatherBetween,
  weatherOfDays,
} from "../forecast.js";
import { forecastFor } from "./helpers.js";

const point = { latitude: 48.85837, longitude: 2.294481 };

test("the location leaves the device with two decimals only", () => {
  const forecast = new URL(forecastUrl(point));
  assert.equal(forecast.origin, "https://api.open-meteo.com");
  assert.equal(forecast.searchParams.get("latitude"), "48.86");
  assert.equal(forecast.searchParams.get("longitude"), "2.29");
  assert.equal(forecast.searchParams.get("forecast_days"), "7");
  assert.equal(
    forecast.searchParams.get("hourly"),
    "temperature_2m,precipitation_probability,precipitation,cloud_cover,weather_code",
  );
  assert.equal(forecast.searchParams.get("temperature_unit"), "celsius");
  assert.equal(new URL(forecastUrl(point, "fahrenheit")).searchParams.get("temperature_unit"), "fahrenheit");
  const air = new URL(airQualityUrl(point));
  assert.equal(air.origin, "https://air-quality-api.open-meteo.com");
  assert.equal(air.searchParams.get("latitude"), "48.86");
});

test("an event's place gives the names of its town, never its street or its venue", () => {
  assert.deepEqual(townNames("WODS, Carrer Sauri, 39, 08901 L'Hospitalet de Llobregat, Barcelona, Spain"), [
    "L'Hospitalet de Llobregat",
    "Barcelona",
  ]);
  assert.deepEqual(townNames("Sports hall, 10 Rue de la République, 69002 Lyon, France"), ["Lyon"]);
  assert.deepEqual(townNames("1600 Amphitheatre Parkway, Mountain View, CA 94043, USA"), ["Mountain View"]);
  assert.deepEqual(townNames("Nice, France"), ["Nice"]);
  // A place with no comma is no address: a room or a nickname.
  assert.deepEqual(townNames("Room B"), []);
  assert.deepEqual(townNames("https://meet.google.com/abc-defg-hij"), []);
  assert.deepEqual(townNames(null), []);
});

test("the search of a town sends its name only, and its answer gives a point and a name", () => {
  const search = new URL(geocodeUrl("L'Hospitalet de Llobregat"));
  assert.equal(search.origin, "https://geocoding-api.open-meteo.com");
  assert.equal(search.pathname, "/v1/search");
  assert.equal(search.searchParams.get("name"), "L'Hospitalet de Llobregat");
  assert.equal(search.searchParams.get("count"), "1");
  assert.deepEqual(readPlace({ results: [{ name: "Lyon", latitude: 45.75, longitude: 4.85, country: "France" }] }), {
    name: "Lyon",
    latitude: 45.75,
    longitude: 4.85,
  });
  assert.equal(readPlace({ generationtime_ms: 0.4 }), null);
  assert.equal(readPlace({ results: [{ name: "Lyon", latitude: 95, longitude: 4 }] }), null);
});

test("the forecast of an event's place comes in the device's time zone, with no weather of now", () => {
  const forecast = new URL(forecastUrl(point, "celsius", "Europe/Madrid"));
  assert.equal(forecast.searchParams.get("timezone"), "Europe/Madrid");
  assert.equal(forecast.searchParams.has("current"), false);
  assert.equal(new URL(forecastUrl(point)).searchParams.get("timezone"), "auto");
});

test("a location must hold numbers in range", () => {
  assert.equal(pointOf(point), point);
  assert.equal(pointOf(null), null);
  assert.equal(pointOf({ latitude: 95, longitude: 0 }), null);
  assert.equal(pointOf({ latitude: "1", longitude: 0 }), null);
});

test("each day gets its 24 hours, its sun times in hours and its UV", () => {
  const forecast = readForecast(forecastFor("2026-03-11"));
  assert.equal(forecast.days.size, 7);
  const today = forecast.days.get("2026-03-11");
  assert.equal(today.hours.length, 24);
  assert.equal(today.hours[17].rain, 35);
  // The sky of each hour too, for the details of an event.
  assert.equal(today.hours[17].code, 61);
  // The cloud cover and the rain in mm of each hour, for the chart.
  assert.equal(today.hours[17].clouds, 100);
  assert.equal(today.hours[17].precipitation, 0.4);
  assert.equal(today.hours[9].clouds, 45);
  assert.equal(today.hours[9].precipitation, 0);
  assert.equal(today.sunrise, 7.2);
  assert.equal(today.uv, 3.2);
  assert.deepEqual(forecast.now, { temperature: 14.2, code: 2, isDay: true });
  assert.equal(readForecast({}), null);
  assert.equal(hourOf("2026-03-11T18:51"), 18 + 51 / 60);
});

test("the readout runs the temperature in a line between two hours", () => {
  const day = {
    hours: Array.from({ length: 24 }, (_, hour) => ({
      temperature: hour,
      rain: hour === 10 ? 40 : 0,
      clouds: hour === 10 ? 75 : 10,
    })),
  };
  assert.deepEqual(weatherAt(day, 10.5), { temperature: 10.5, rain: 40, clouds: 75 });
  assert.deepEqual(weatherAt(day, 23.9), { temperature: 23, rain: 0, clouds: 10 });
});

test("one scale for every day, with the round temperatures as its reference lines", () => {
  assert.deepEqual(chartScale([7, 12, 19]), { low: 5, high: 21, lines: [10, 20] });
  assert.deepEqual(chartScale([45, 60], "fahrenheit"), { low: 41, high: 64, lines: [60] });
  // A flat week still gets a span, so a change of one degree does not fill the chart.
  assert.deepEqual(chartScale([15, 15]), { low: 9, high: 21, lines: [10, 20] });
  assert.equal(chartScale([null]), null);
});

test("a height in the chart: the top is the warmest, and a value outside the scale stays inside", () => {
  const scale = { low: 0, high: 20, lines: [10] };
  assert.equal(heightOf(scale, 10), 50);
  assert.equal(heightOf(scale, 20), 0);
  assert.equal(heightOf(scale, -5), 100);
});

test("the twilight: night before dawn and after dusk, a smooth fade of two hours around sunrise and sunset", () => {
  const stops = twilight(7, 19);
  const at = (hour) => stops.find((stop) => stop.hour === hour);
  assert.equal(stops[0].hour, 0);
  assert.equal(stops.at(-1).hour, 24);
  assert.deepEqual(at(0), { hour: 0, night: 1 });
  assert.deepEqual(at(24), { hour: 24, night: 1 });
  // The fade is centred on the sun: half night at sunrise and at sunset, full night an hour before
  // sunrise and an hour after sunset, full day an hour after sunrise and an hour before sunset.
  assert.equal(at(7).night, 0.5);
  assert.equal(at(19).night, 0.5);
  assert.equal(at(6).night, 1);
  assert.equal(at(8).night, 0);
  assert.equal(at(18).night, 0);
  assert.equal(at(20).night, 1);
  // It eases in and out, in many steps, so the change has no hard edge and no straight ramp.
  const dawn = stops.filter((stop) => stop.hour > 6 && stop.hour < 8);
  assert.ok(dawn.length >= 5);
  assert.ok(dawn.every((stop) => stop.night > 0 && stop.night < 1));
  assert.ok(at(6.333).night > 1 - 1 / 6);
  assert.ok(stops.every((stop, index) => index === 0 || stop.hour >= stops[index - 1].hour));
  // At midday there is no night.
  assert.ok(stops.filter((stop) => stop.hour > 9 && stop.hour < 17).every((stop) => stop.night === 0));
  // A dawn near midnight is cut at the edge of the day, with the share of night of that moment.
  const early = twilight(0.5, 23.5);
  assert.ok(early[0].night > 0 && early[0].night < 1);
  assert.ok(early.every((stop) => stop.hour >= 0 && stop.hour <= 24));
  // With no sunrise and no sunset, nothing is drawn.
  assert.deepEqual(twilight(null, null), []);
});

test("the clouds hang from the top of the chart: their length is the cloud cover", () => {
  const hours = (cover) => Array.from({ length: 24 }, (_, hour) => ({ clouds: cover(hour) }));
  const full = cloudCurtain(
    hours(() => 100),
    { clouds: 100 },
  );
  assert.ok(full.startsWith("M0,0 L0,100"));
  assert.ok(full.endsWith("L24,0 Z"));
  // A clear sky draws a curtain of no length, and the curve never leaves the chart.
  const clear = cloudCurtain(
    hours(() => 0),
    null,
  );
  assert.ok(clear.startsWith("M0,0 L0,0"));
  const numbers = (path) => [...path.matchAll(/-?\d+(?:\.\d+)?/gu)].map((match) => Number(match[0]));
  const mixed = cloudCurtain(
    hours((hour) => (hour % 2 === 0 ? 0 : 100)),
    null,
  );
  assert.ok(numbers(mixed).every((value) => value >= 0 && value <= 100));
  // The line runs on to the first hour of the next day, as the temperature does.
  assert.ok(
    cloudCurtain(
      hours(() => 0),
      { clouds: 60 },
    ).includes(" 24,60"),
  );
  // An hour with no cover is skipped; with fewer than two, there is no curtain.
  const gaps = hours((hour) => (hour === 3 ? null : 50));
  assert.ok(cloudCurtain(gaps, null) !== null);
  assert.equal(
    cloudCurtain(
      hours(() => null),
      null,
    ),
    null,
  );
});

test("the rain bars get darker with more rain: light, medium and heavy by the millimetres", () => {
  assert.equal(rainLevel(0), "light");
  assert.equal(rainLevel(0.4), "light");
  assert.equal(rainLevel(null), "light");
  assert.equal(rainLevel(1), "medium");
  assert.equal(rainLevel(3.9), "medium");
  assert.equal(rainLevel(4), "heavy");
  assert.equal(rainLevel(12), "heavy");
});

test("the words of the sky, the air quality and the degrees", () => {
  assert.deepEqual(sky(61), { text: "Light rain", icon: "rain" });
  assert.deepEqual(sky(1234), { text: "Unknown", icon: "cloud" });
  assert.equal(airQualityOf({ current: { european_aqi: 27.6 } }), 28);
  assert.equal(airQualityOf({}), null);
  assert.equal(degrees(12.6), "13°");
  assert.equal(degrees(null), "–");
});

/** A made-up forecast of two days: the temperature is the hour, plus 30 on the second day. */
function twoDays() {
  const day = (date, plus) => ({
    date,
    code: plus === 0 ? 3 : 0,
    high: 23 + plus,
    low: plus,
    hours: Array.from({ length: 24 }, (_, hour) => ({
      temperature: hour + plus,
      rain: hour === 15 ? 70 : hour === 2 ? 20 : 0,
      code: hour === 15 ? 63 : 2,
    })),
  });
  return {
    now: null,
    days: new Map([
      ["2026-03-11", day("2026-03-11", 0)],
      ["2026-03-12", day("2026-03-12", 30)],
    ]),
  };
}

test("the weather during an event: the lowest and highest temperature, the most rain and the worst sky", () => {
  const forecast = twoDays();
  const at = (text) => new Date(text);
  assert.deepEqual(weatherBetween(forecast, at("2026-03-11T13:30:00Z"), at("2026-03-11T16:15:00Z")), {
    low: 13.5,
    high: 16.25,
    rain: 70,
    code: 63,
  });
  assert.deepEqual(weatherBetween(forecast, at("2026-03-11T09:10:00Z"), at("2026-03-11T09:40:00Z")), {
    low: 9 + 10 / 60,
    high: 9 + 40 / 60,
    rain: 0,
    code: 2,
  });
  // Over midnight, the hours of both days count.
  assert.deepEqual(weatherBetween(forecast, at("2026-03-11T22:00:00Z"), at("2026-03-12T03:00:00Z")), {
    low: 22,
    high: 33,
    rain: 20,
    code: 2,
  });
  // Outside the forecast, nothing.
  assert.equal(weatherBetween(forecast, at("2026-03-20T09:00:00Z"), at("2026-03-20T10:00:00Z")), null);
  assert.equal(weatherBetween(null, at("2026-03-11T09:00:00Z"), at("2026-03-11T10:00:00Z")), null);
});

test("with no sky for each hour, the sky of the day stands in", () => {
  const forecast = twoDays();
  for (const hour of forecast.days.get("2026-03-11").hours) hour.code = null;
  const during = weatherBetween(forecast, new Date("2026-03-11T09:00:00Z"), new Date("2026-03-11T10:00:00Z"));
  assert.equal(during.code, 3);
});

test("the weather of all-day events: the low, the high and the most rain of their days", () => {
  const forecast = twoDays();
  assert.deepEqual(weatherOfDays(forecast, "2026-03-11", "2026-03-11"), { low: 0, high: 23, rain: 70, code: 3 });
  assert.deepEqual(weatherOfDays(forecast, "2026-03-11", "2026-03-14"), { low: 0, high: 53, rain: 70, code: 3 });
  assert.equal(weatherOfDays(forecast, "2026-03-20", "2026-03-21"), null);
});

test("chartLayers shows each layer of the chart unless config.json turns it off", () => {
  const all = { temperature: true, clouds: true, rain: true, daylight: true };
  assert.deepEqual(chartLayers({}), all);
  assert.deepEqual(chartLayers(null), all);
  assert.deepEqual(chartLayers({ showTemperature: true, showRain: "no" }), all);
  assert.deepEqual(chartLayers({ showTemperature: false, showDaylight: false }), {
    temperature: false,
    clouds: true,
    rain: true,
    daylight: false,
  });
  assert.deepEqual(chartLayers({ showClouds: false, showRain: false }), {
    temperature: true,
    clouds: false,
    rain: false,
    daylight: true,
  });
});
