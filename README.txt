Turn any URL that answers with JSON into a Homey device.

Enter the URL, and Homey fetches it once and lists every value in it. Tick the ones you want: each becomes a value on the device, with its own history (Insights) and Flow cards. Numbers get a unit from their name where it is clear, such as % for usage_percent or MB for memory_mb.

Good for server stats, home-made sensors, status pages and any API that answers with JSON. Homey fetches the URL itself, so addresses on your home network work too, and request headers can carry an API key.

Flow cards: a value changed, the URL stopped answering, a value is above a number, a value is a given text, the URL answers, and fetch now.

To change the URL or the values later, choose Repair on the device.
