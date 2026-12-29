// Compatibility wrapper for the original synthetic experiment. The backup script
// uses the same bounded inventory only when the new format is explicitly requested.
export { makeMediaInventory as makeLabMediaInventory, compareMediaInventory as compareLabMediaInventory } from '../scripts/backup-media-inventory';
export type { MediaInventory as LabMediaInventory } from '../scripts/backup-media-inventory';
