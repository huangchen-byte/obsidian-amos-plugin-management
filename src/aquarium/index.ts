export {
  AQUARIUM_DEFAULTS,
  AQUARIUM_LIMITS,
  aquariumData,
  clampAquariumValue,
  type AquariumConfig,
  type AquariumNumericKey,
  type NumericLimit,
} from "./config";
export { AquariumController, isEmptyLeaf, type AquariumHost } from "./controller";
export { AsciiRenderer } from "./renderer";
export { AQUARIUM_CANVAS_CLASS, AQUARIUM_HOST_CLASS, AquariumScene } from "./scene";
export {
  FISH_SPECIES,
  SHARK_CAST,
  SHARK_KINDS,
  SHARK_SHAPES,
  sharksFor,
  type FishSpeciesSpec,
  type SharkCastSpec,
  type SharkKind,
  type SharkShape,
} from "./shapes";
export {
  AquariumSimulation,
  SHARK_NODES,
  type Fish,
  type PointerState,
  type Shark,
  type SimulationOptions,
  type WorldEvent,
} from "./simulation";
