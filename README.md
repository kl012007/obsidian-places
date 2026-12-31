# My Places

A map of the earth inside Obsidian, with your own places on it. Each place is a normal note.

![A restaurant in Beşiktaş on the map](docs/street.png)

- Green dots are places you have been to, blue ones you want to go to, and a star marks favourites. Add your own lists and colours in the settings.
- Zoom from the globe down to streets, buildings and shop names.
- Add a place with a search, a tap on a shop on the map, a right-click, your location, coordinates, or a link from Google Maps, OpenStreetMap, Apple Maps, Bing or Waze. Address, opening hours, phone and website are filled in if OpenStreetMap has them.
- Every place has a scoring table with weights. The rows depend on the category, and you can change them in the settings or for one place. Everything is saved in the note's properties.
- Search for a city or district and choose "Only this area" to blank out everything else.
- A list to filter and sort, and a Bases table.
- Keeps your places the same on your phone and computer, over your own Wi-Fi.

![Only Beşiktaş](docs/besiktas.png)
![The scoring table](docs/score.png)

Free sources have no reviews or star ratings like Google does.

## Install

Needs Obsidian 1.11.4 or newer.

**With BRAT (easiest):** install [BRAT](https://github.com/TfTHacker/obsidian42-brat), choose "Add beta plugin" and enter `kl012007/obsidian-places`. Then turn on **My Places** under Settings → Community plugins.

**By hand:** copy `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/kl012007/obsidian-places/releases/latest) into `<your vault>/.obsidian/plugins/my-places/`, restart Obsidian, then turn on **My Places** under Settings → Community plugins.

## Use

Open the map with the pin icon on the left, or the command **Open the map**. There are commands for these too:

| Command | |
| --- | --- |
| Search for a place | Opens the map with the cursor in the search |
| Add the place where I am | Uses your location, which often doesn't work on computers |
| Add a place from a copied link or coordinates | Reads what you copied |
| Open the table of places | The Bases table with all places |
| Show this place on the map, Score this place, Add a visit today to this place | For the note you have open |
| Fill in this place's missing details | Looks the place up again, and only adds what its note doesn't say |

New places go to the folder `Places`. You can move them anywhere, because every note with the property `coordinates`, such as `41.0256, 28.9741`, is on the map. The settings also have the text of new notes, your lists and categories, and the map: streets, OpenStreetMap, your own, or a world outline that works offline.

## Sync between your devices

Optional, and needs the plugin [LAN Link](https://github.com/kl012007/obsidian-lan-link) 1.0.0 or newer and My Places 1.1.0 or newer on each device. Under **Your other devices** in the settings of My Places, tap **Connect** on both, show the code on one and scan it on the other. Then turn each other on there, on both. With LAN Link 1.1.0 or newer, a device that you connect like this is only for My Places. If you connect in LAN Link instead, turn on My Places there, on both devices. Only do this with your own devices: they get the notes of all your places and can change them.

- Your places, lists and categories are kept the same. Other notes, attachments and the rest of the settings stay where they are.
- Changes made apart from each other are put together, each property by itself. If both devices changed the same one, the later change stays. If both changed the same lines of the text, both versions are kept, one below the other.
- A place deleted on one device goes to the trash on the other, unless it was changed there. One that was deleted while Obsidian was closed comes back.
- If another note already has the name of a place, neither is changed, and the settings say so.

If something else syncs this vault already, such as Obsidian Sync or Syncthing, leave this off.

## What is sent to whom

No key or account is needed, and there is no tracking. Each service sees your IP address. All of them can be switched off or replaced in the settings, except Google, which is only asked when you tap a button for it.

- **Your own devices**, if you turn on syncing: the notes of all places, your lists and your categories. LAN Link sends them directly over your network.
- **OpenFreeMap** (or the map you choose): which part of the map you look at.
- **Photon**: what you type in the search, and roughly where the map is.
- **Nominatim**: what you search for with Enter, the spot or place you add, and areas you show by themselves.
- **Overpass**: the place or spot, if Nominatim doesn't answer or you choose it, and to see what is at a spot when the map can't tell, as on any map but Streets.
- **Wikipedia and Wikidata**: the place's name or spot, for a description and a picture. The picture stays there, and is loaded when you look at the place.
- **Google**: a short link such as `maps.app.goo.gl/…`, only if you paste one and tap **Look up this short link**. Long links are read on your device.

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, tiles by [OpenFreeMap](https://openfreemap.org) and OpenMapTiles, outline by Natural Earth, drawn with MapLibre GL JS. Without a connection you see the outline and the parts of the map you looked at before.

## Tested so far

Tested in Obsidian 1.16.2 on Linux, with live answers from OpenFreeMap, Nominatim, Wikipedia and Wikidata: adding places, scores, filters, areas, dark mode, a restart, no connection and 2,000 places. The phone layout was only looked at in Obsidian's phone emulation.

Syncing was tested with simulated devices, and between two copies of Obsidian on one computer, with a LAN Link changed to accept that computer's address: new places, changes to the same place on both, and a restart. Not over a real Wi-Fi.

Not tested: real phones, Windows and macOS, live answers from Photon and Overpass (they couldn't be reached, so only made-up answers were tested), Wikipedia pictures, short Google Maps links and your own map servers. In the phone emulation, press and hold opened the menu for adding a place, but adding one that way wasn't tried to the end.

## Important Notice

Please keep in mind this is a personal endeavour filled with some clanker-slop however any issue reported is always welcome

## Release

Bump `version` in `manifest.json` (and add it to `versions.json`), then push to `main`. A workflow builds and publishes the release.

## Build

`npm install && npm run build`. Run the tests with `npm test`.

## License

[MIT](LICENSE)
