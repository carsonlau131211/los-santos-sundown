// Hand-authored shop portals. All interior offsets use yaw 0: forward is -Z.
// No world generation, RNG, DOM, or mutable game state belongs in this module.
const freezeSite = site => Object.freeze({
  ...site,
  exterior: Object.freeze(site.exterior),
  origin: Object.freeze(site.origin),
  room: Object.freeze(site.room),
  entry: Object.freeze(site.entry),
  exit: Object.freeze(site.exit),
  register: Object.freeze(site.register)
});

export const SHOP_SITES = Object.freeze([
  freezeSite({
    id: 'lark-bakery',
    name: '雲雀烘焙坊',
    exterior: { x: -8.2, y: .18, z: 39 },
    yaw: Math.PI / 2,
    origin: { x: -16, y: 400, z: 39 },
    room: { w: 10, d: 10, h: 4.4 },
    entry: { x: 0, z: 3.0 },
    exit: { x: 0, z: 3.8 },
    register: { x: 0, z: -2.6 },
    registerReach: 1.9,
    indoorYaw: 0
  }),
  freezeSite({
    id: 'cove-mart',
    name: '海灣便利商店',
    exterior: { x: -59.5, y: .18, z: 20.5 },
    yaw: Math.PI / 2,
    origin: { x: -76, y: 400, z: 28 },
    room: { w: 10, d: 10, h: 4.4 },
    entry: { x: 0, z: 3.0 },
    exit: { x: 0, z: 3.8 },
    register: { x: 0, z: -2.6 },
    registerReach: 1.9,
    indoorYaw: 0
  })
]);
