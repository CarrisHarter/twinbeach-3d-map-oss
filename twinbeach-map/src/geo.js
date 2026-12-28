// Shared geographic placement for Twin Beach.
// dem.meta.bounds describes the grid edges while row/column anchors sit at
// grid nodes: row 0 is north, row rows-1 is south, column 0 is west and
// column cols-1 is east. Every map prop, shoreline check and future #48/#7
// placement should convert latitude/longitude through this module instead of
// hard-coding world offsets.

export const DEFAULT_WORLD_HEIGHT = 140;

export function createGeoMapping(meta, worldHeight = DEFAULT_WORLD_HEIGHT) {
  const { cols, rows, bounds, physWidthM, physHeightM } = meta;
  const latSpan = bounds.north - bounds.south;
  const lonSpan = bounds.east - bounds.west;
  const worldWidth = worldHeight * (physWidthM / physHeightM);

  const latLonToGrid = (lat, lon) => ({
    r: ((bounds.north - lat) / latSpan) * (rows - 1),
    c: ((lon - bounds.west) / lonSpan) * (cols - 1)
  });

  const gridToLatLon = (r, c) => ({
    lat: bounds.north - (r / (rows - 1)) * latSpan,
    lon: bounds.west + (c / (cols - 1)) * lonSpan
  });

  const gridToWorld = (r, c) => ({
    x: (c / (cols - 1) - 0.5) * worldWidth,
    z: (r / (rows - 1) - 0.5) * worldHeight
  });

  const worldToGrid = (x, z) => ({
    c: (x / worldWidth + 0.5) * (cols - 1),
    r: (z / worldHeight + 0.5) * (rows - 1)
  });

  const latLonToWorld = (lat, lon) => {
    const { r, c } = latLonToGrid(lat, lon);
    return gridToWorld(r, c);
  };

  const cellSizeM = {
    x: physWidthM / (cols - 1),
    y: physHeightM / (rows - 1)
  };

  return {
    meta,
    worldWidth,
    worldHeight,
    cellSizeM,
    latLonToGrid,
    gridToLatLon,
    gridToWorld,
    worldToGrid,
    latLonToWorld
  };
}
