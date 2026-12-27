# My Places

A map of the earth inside Obsidian, with your own places on it. Each place is a normal note.

![A restaurant in Beşiktaş on the map](docs/street.png)

- Green dots are places you have been to, blue ones you want to go to, and a star marks favourites. Add your own lists and colours in the settings.
- Zoom from the globe down to streets, buildings and shop names.
- Add a place with a search, a tap on a shop on the map, a right-click, your location, coordinates, or a Google Maps or OpenStreetMap link. Address, opening hours, phone and website are filled in if OpenStreetMap has them.
- Every place has a scoring table with weights. The rows depend on the category, and you can change them in the settings or for one place. Everything is saved in the note's properties.
- Search for a city or district and choose "Only this area" to blank out everything else.
- A list to filter and sort, and a Bases table.

![Only Beşiktaş](docs/besiktas.png)
![The scoring table](docs/score.png)

Free sources have no reviews or star ratings like Google does.

## Install

Install [BRAT](https://github.com/TfTHacker/obsidian42-brat), choose "Add beta plugin" and enter `kl012007/obsidian-places`. Needs Obsidian 1.11.4 or newer.

## What is sent to whom

No key or account is needed, and there is no tracking. Each service sees your IP address. All of them can be switched off or replaced in the settings.

- **OpenFreeMap** (or the map you choose): which part of the map you look at.
- **Photon**: what you type in the search, and roughly where the map is.
- **Nominatim**: what you search for with Enter, the spot or place you add, and areas you show by themselves.
- **Overpass**: the place or spot, only if Nominatim doesn't answer or you choose it.
- **Wikipedia and Wikidata**: the place's name or spot, for a description and a picture.

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, tiles by [OpenFreeMap](https://openfreemap.org) and OpenMapTiles, outline by Natural Earth, drawn with MapLibre GL JS. Without a connection you see the outline and the parts of the map you looked at before.

## Tested so far

Tested in Obsidian 1.16.2 on Linux, with live answers from OpenFreeMap, Nominatim, Wikipedia and Wikidata: adding places, scores, filters, areas, dark mode, a restart, no connection and 2,000 places. The phone layout was only looked at in Obsidian's phone emulation.

Not tested: real phones, Windows and macOS, live answers from Photon and Overpass (they couldn't be reached, so only made-up answers were tested), Wikipedia pictures, short Google Maps links and your own map servers. In the phone emulation, press and hold opened the menu for adding a place, but adding one that way wasn't tried to the end.

## Important Notice

Please keep in mind this is a personal endeavour filled with some clanker-slop however any issue reported is always welcome

## Release

Bump `version` in `manifest.json` (and add it to `versions.json`), then push to `main`. A workflow builds and publishes the release.
