# JSON Device for Homey

![A laptop showing JSON, with its values floating above it: 21.4 °C, 82 % and 3.2 kW](assets/images/xlarge.png)

Turn any URL that answers with JSON into a Homey device.

Website: **[jsondevice.thomassidor.com](https://jsondevice.thomassidor.com/)**

Enter the URL. Homey fetches it once and lists every value in it. Tick the ones you want, and each one becomes a value on the device with its own Insights history and Flow cards.

```json
{
  "cpu": { "usage_percent": 3.4 },
  "memory": { "total_mb": 3814, "free_percent": 82 },
  "system": { "os": "Ubuntu 26.04.1 LTS" },
  "apps": { "tallykeeper": { "state": "healthy" } }
}
```

This document becomes a device that shows *CPU usage 3.4 %*, *Memory total 3814 MB*, *Memory free 82 %*, *System OS Ubuntu 26.04.1 LTS* and *Tallykeeper state healthy*.

## How values are mapped

- Every scalar leaf has a dotted path: `cpu.usage_percent`, `apps.tallykeeper.state`. Array items use their index: `items.0.name`.
- When every item of a list has a unique `name`, `id`, `key` or similar, pairing offers its values by that instead: `containers[name=web].cpu_percent`. That keeps showing the container named web when the list changes order. Use the index path instead (`containers.0.cpu_percent`) when you want whatever item is first.
- Numbers become `json_number.<path>` with Insights. Text becomes `json_text.<path>`. Booleans become `json_boolean.<path>`.
- A Unix timestamp (seconds or milliseconds) under a time-like key (`booted`, `last_success`, `created_at`, `unix`…) becomes a date, `json_text.<path>`, shown in Homey's timezone. The "value changed" Flow token `number` carries its Unix time. Devices that already show it as a number keep showing a number.
- The name and unit come from the key: `_percent` gives %, `_mb` gives MB, `_bytes_per_s` gives B/s, `_celsius` gives °C, `uptime` gives s, and so on.
- A value's type is learned the first time it has a value, and a `null` later keeps the type.

## Settings

| Setting | |
|---|---|
| URL | http:// or https://. Addresses on your home network work too. A login in the URL (`http://user:pass@nas.local/api`) is sent as Basic auth. |
| Request headers | One per line, `Name: value`, e.g. `Authorization: Bearer …` |
| Fetch every | 5 seconds to 24 hours, 60 by default |
| Values to show | One path per line, or `path \| Name \| unit` to set the name and unit yourself. Add `\| scale \| offset` to convert a number, see below |

### Scale and offset

Some sources send raw integers: a temperature in 0.1 K, a voltage in 0.01 V. Two optional columns after the unit convert them, as *shown = raw × scale + offset*:

```
packData.0.maxTemp | Pack temp | °C | 0.1 | -273.1
properties.BatVolt | Battery | V | 0.01
```

A raw 2890 shows as 15.9 °C, and a raw 2581 as 25.81 V. Leave out the offset when you only need a scale; an empty scale is 1 and an empty offset is 0. The result is rounded to the decimals of the numbers involved, so it shows 15.9 and not 15.899999999. The converted number is the one in Insights and in Flow cards. Scale and offset apply to numbers only; text, booleans and dates are left alone. Lines without them work as before.

**Repair** on the device opens the pairing screen again with the current settings. It is the easy way to change the URL or tick other values.

## Flow cards

- **When:** a value changed (one value or any value, with the name, the text and the number as tokens) · the URL stopped answering (once per outage)
- **And:** a value is above a number · a value is a given text (case-insensitive) · the URL answers
- **Then:** fetch now

When a fetch fails, the device shows a warning and keeps its last values.

## Development

```sh
npm install
npm test               # vitest
npm run typecheck
npm run validate       # homey app validate --level publish
npx homey app run      # run on your Homey
```

### Store assets

Athom reviews the App Store assets against its [guidelines](https://apps.developer.homey.app/app-store/guidelines). `homey app validate` checks almost none of them, so `test/store.test.ts` does:

| Asset | Rule |
|---|---|
| `assets/icon.svg`, `drivers/json/assets/icon.svg` | Line art on a transparent, full 960 canvas: no fills, gradients or background. Homey draws an icon as a white mask on `brandColor`, as small as 24 px. The driver icon is a gauge between JSON's braces (values read from JSON), not the app icon, and the device picture shows the same gauge on its screen. |
| `assets/images/*` | A lively photo that shows what the app does, not a drawing. Only text that belongs to the scene (the JSON and its values), no brand logos, no Homey logo or hardware. The photo's licence has to allow it. |
| `drivers/json/assets/images/*` | A recognisable picture of the device on white, not the app image. |
| `README.txt`, `README.da.txt` | Plain text, one or two paragraphs, no URLs, no Markdown, no list of features or Flow cards. A translated description needs a translated readme. |
| `description` | A one-line tagline, without the app name. |

Both images are made in code from one photo in `artwork/photos/`, whose readme notes the source and licence: the script fills the laptop's screen, adds the values, and cuts the laptop out on white for the driver. To change them, edit the scenes and re-render (it needs the fonts Roboto and DejaVu Sans Mono):

```sh
npm run images         # scripts/images.mjs → assets/images, drivers/json/assets/images, website/og.jpg, artwork/forum/banner.jpg, artwork/renders
npm run icons          # scripts/render-icons.mjs → artwork/renders/icons.png: both icons as Homey draws them, 24 px to 144 px
```

Look at the 24 px row before you ship an icon redraw, then check the real thing: an app installed with `homey app install` shows its icons on the Homey. Homey's renderer is stricter than a browser: it ignores `fill`, `stroke` and the like on the root `<svg>`, so put them on a `<g>`, and it draws nothing for a zero-length path, so draw dots as circles. The test checks both.

### Website

`website/` is the page at https://jsondevice.thomassidor.com: plain HTML and CSS with no build step and nothing inline except a JSON-LD block. Its only script is the privacy-friendly analytics of [tallykeeper](https://github.com/thomassidor/tallykeeper) (`/_tk/script.js`, served from the site's own origin), and it's hosted with [sitekeeper](https://github.com/thomassidor/sitekeeper), whose site config holds its CSP: `'self'` only. `test/website.test.ts` checks that the page loads nothing from elsewhere and keeps the tracker. `website/` is in `.homeyignore`, so it doesn't ship with the app.

```sh
npm run website:images                                         # scripts/website.mjs → website/hero.webp, from the store image
hostctl deploy jsondevice.thomassidor.com --dir website        # deploy it as it is
```

A change to what the app does belongs in both this README and the page.
