<img src="docs/banner.jpg" alt="Santiago's Metro on a tilted 3D map" />

# Santiago

**[santiago.usecroma.com](https://santiago.usecroma.com)**

Santiago's public transport in 3D. Metro, trains, and the buses on their way to every stop, live. Built on the [Croma API](https://docs.usecroma.com/guides/chile/red-movilidad).

<table>
  <tr>
    <td><img src="docs/station.jpg" alt="Departures at a station" /></td>
    <td><img src="docs/street.jpg" alt="Bus stops at street level" /></td>
  </tr>
</table>

## Run

```bash
cp .env.example .env   # your key from platform.usecroma.com
npm run dev            # localhost:5229
```

Node 20.6 or newer. Nothing to install, nothing to build.

## Inside

- `lib/croma.mjs` keeps the key on the server and caches answers
- `server.mjs` runs it locally, `api/` runs it on Vercel
- `public/app.js` draws the map with MapLibre GL
- `npm run network` refreshes the Metro and train lines

## Credits

Data from Red Movilidad through Croma. Map by [OpenFreeMap](https://openfreemap.org) and OpenStreetMap contributors. MIT.
