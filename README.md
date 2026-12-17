# JSON Device for Homey

Turn any URL that answers with JSON into a Homey device.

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
- Numbers become `json_number.<path>` with Insights. Text becomes `json_text.<path>`. Booleans become `json_boolean.<path>`.
- The name and unit come from the key: `_percent` gives %, `_mb` gives MB, `_bytes_per_s` gives B/s, `_celsius` gives °C, and so on.
- A value's type is learned the first time it has a value, and a `null` later keeps the type.

## Settings

| Setting | |
|---|---|
| URL | http:// or https://. Addresses on your home network work too. |
| Request headers | One per line, `Name: value`, e.g. `Authorization: Bearer …` |
| Fetch every | 5 seconds to 24 hours, 60 by default |
| Values to show | One path per line, or `path \| Name \| unit` to set the name and unit yourself |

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
npm run images         # re-render the store images from assets/icon.svg
```
