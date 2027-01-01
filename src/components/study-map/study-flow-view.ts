import type { CSSProperties } from "react";
import {
  FAN_CARD_HEIGHT,
  FAN_CARD_WIDTH,
  FAN_MAX_CARDS,
  fanPositions,
  type Deck,
} from "@/lib/study-map/decks";
import { CARD_WIDTH, type FlowItem } from "@/lib/study-map/flow";
import type { DeckLayerProps } from "./study-flow-layers";
import {
  TOP_INSET,
  clamp,
  connector,
  matchesQuery,
  type Camera,
  type Model,
  type ModuleModel,
  type Placed,
  type Table,
} from "./study-flow-model";
import type { ColouredTopic } from "./study-flow-panels";

type TagsShown = (item: FlowItem) => FlowItem["tags"];

/** the highlight or fade flags on each card, keyed by ref. a card with none is left out */
export function cardStates({
  model,
  trail,
  selected,
  related,
  selectedRelated,
  focus,
  connect,
  flash,
  query,
  tagsShown,
}: {
  model: Model;
  trail: FlowItem[];
  selected: string | null;
  related: Set<string>;
  selectedRelated: Set<string>;
  focus: { topicId: string } | null;
  connect: { from: string } | null;
  flash: string | null;
  query: string;
  tagsShown: TagsShown;
}): Map<string, string> {
  const state = new Map<string, string>();
  const trailRefs = new Set(trail.map((item) => item.ref));
  for (const placed of model.ordered) {
    const flags: string[] = [];
    const { ref } = placed.item;
    if (ref === selected) flags.push("selected");
    if (related.has(ref)) flags.push("related");
    // a picked card fades everything it has nothing to do with
    if (
      !focus &&
      !connect &&
      selected &&
      ref !== selected &&
      !selectedRelated.has(ref)
    )
      flags.push("dim");
    if (ref === flash) flags.push("flash");
    if (query && !matchesQuery(placed, query, model.topics)) flags.push("dim");
    if (focus && !trailRefs.has(ref)) {
      const touches = tagsShown(placed.item).some(
        (tag) => tag.topicId === focus.topicId,
      );
      flags.push(touches ? "supporting" : "dim");
    }
    if (
      connect &&
      placed.item.mapId !== model.byRef.get(connect.from)?.item.mapId
    )
      flags.push("dim");
    if (flags.length) state.set(ref, flags.join(" "));
  }
  return state;
}

/** where the preview panel goes: beside its card, or in the corner over the decks */
export function previewPlacement(
  view: Camera & { w: number; h: number },
  deckMode: boolean,
  placed: Placed,
): CSSProperties {
  if (deckMode) {
    const width = Math.min(340, view.w - 16);
    const top = view.w < 640 ? Math.max(8, view.h - 420) : TOP_INSET + 8;
    return {
      left: view.w - width - (view.w < 640 ? 8 : 16),
      top,
      width,
      maxHeight: view.h - top - 8,
    };
  }
  const cardLeft = placed.x * view.z + view.x;
  const cardRight = (placed.x + CARD_WIDTH) * view.z + view.x;
  const cardTop = placed.y * view.z + view.y;
  const width = Math.min(360, view.w - 16);
  const left =
    cardRight + 12 + width < view.w
      ? cardRight + 12
      : Math.max(8, cardLeft - 12 - width);
  const height = Math.min(560, view.h - 16);
  const top = clamp(cardTop, 8, Math.max(8, view.h - height - 8));
  return { left, top, width, maxHeight: view.h - top - 8 };
}

export function openFan(
  table: Table,
  openKey: string | null,
  visibleRefs: (deck: Deck) => string[],
) {
  for (const { table: moduleTable, originY } of table.modules) {
    const deck = moduleTable.decks.find((entry) => entry.id === openKey);
    if (!deck) continue;
    const all = visibleRefs(deck);
    const refs = all.slice(0, FAN_MAX_CARDS);
    const more = all.length - refs.length;
    const slots = fanPositions(
      { x: deck.x, y: originY + deck.y },
      refs.length + (more > 0 ? 1 : 0),
      table.width,
    );
    return { deck, refs, more, slots };
  }
  return null;
}

/** the picked card in a fan points at the decks of whatever it links to */
export function deckLinks({
  model,
  table,
  openDeck,
  selected,
  related,
  visibleRefs,
}: {
  model: Model;
  table: Table;
  openDeck: string | null;
  selected: string | null;
  related: Set<string>;
  visibleRefs: (deck: Deck) => string[];
}): { lines: DeckLayerProps["lines"]; lit: Set<string> } {
  const lines: DeckLayerProps["lines"] = [];
  const lit = new Set(openDeck ? [openDeck] : []);
  if (!openDeck || !selected) return { lines, lit };

  const fan = openFan(table, openDeck, visibleRefs);
  if (!fan) return { lines, lit };
  const slot = fan.slots[fan.refs.indexOf(selected)];
  if (!slot) return { lines, lit };

  const deckOf = (ref: string) => {
    const placed = model.byRef.get(ref);
    const key = placed?.module.layout.primary.get(ref);
    const entry = table.modules.find(({ module }) => module === placed?.module);
    const deck = entry?.table.decks.find((candidate) => candidate.key === key);
    return entry && deck ? { deck, originY: entry.originY } : null;
  };
  const labelFor = (other: string) =>
    model.links.find(
      (link) =>
        (link.source === selected && link.target === other) ||
        (link.target === selected && link.source === other),
    )?.label ?? (model.sources.has(selected) ? "uses" : "used in");
  const seen = new Set<string>();
  for (const other of related) {
    const target = deckOf(other);
    if (!target || target.deck.id === openDeck) continue;
    if (seen.has(target.deck.id)) continue;
    seen.add(target.deck.id);
    lit.add(target.deck.id);
    const geometry = connector(
      { x: slot.x, y: slot.y, w: FAN_CARD_WIDTH, h: FAN_CARD_HEIGHT },
      {
        x: target.deck.x,
        y: target.originY + target.deck.y,
        w: target.deck.width,
        h: target.deck.height,
      },
    );
    lines.push({
      key: `${selected}-${target.deck.id}`,
      d: geometry.d,
      x: geometry.mid.x,
      y: geometry.mid.y,
      label: labelFor(other),
    });
  }
  return { lines, lit };
}

/** what the trail panel lists beside the stops: extra cards, neighbouring topics and bridges */
export function trailContext(
  model: Model,
  module: ModuleModel,
  topic: ColouredTopic,
  stops: Map<string, number>,
  tagsShown: TagsShown,
) {
  return {
    supporting: module.items.filter(
      (item) =>
        !stops.has(item.ref) &&
        tagsShown(item).some((tag) => tag.topicId === topic.id),
    ),
    goesWith: module.topics
      .filter((other) => other.id !== topic.id)
      .map((other) => ({
        topic: other,
        count: module.items.filter(
          (item) =>
            item.tags.some((tag) => tag.topicId === other.id) &&
            item.tags.some((tag) => tag.topicId === topic.id),
        ).length,
      }))
      .filter((entry) => entry.count > 0)
      .sort((a, b) => b.count - a.count),
    bridges: model.bridges
      .filter((bridge) => bridge.a === topic.id || bridge.b === topic.id)
      .flatMap((bridge) => {
        const other = model.topics.get(
          bridge.a === topic.id ? bridge.b : bridge.a,
        );
        const target = model.modules.find(
          (entry) => entry.mapId === other?.mapId,
        );
        return other && target
          ? [{ topic: other, bridge, moduleName: target.name }]
          : [];
      }),
  };
}
