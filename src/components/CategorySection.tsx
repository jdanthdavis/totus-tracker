import { memo, useState } from "react";
import { groupById } from "../../shared/data";
import type { Category } from "../../shared/types";
import { useStore } from "../app/context";
import { visibleGroups, type Filters } from "../app/filters";
import { number } from "../app/format";
import { GroupSection } from "./GroupSection";

export const CategorySection = memo(function CategorySection({
  category,
  filters,
}: {
  category: Category;
  filters: Filters;
}) {
  const stats = useStore((store) => store.getCategoryStats(category));
  const ids = useStore((store) =>
    visibleGroups(category.groups, filters, store.getValue, store.getGroupStats)
      .map((g) => g.id)
      .join(" "),
  );
  const [open, setOpen] = useState(false);
  const searching = filters.query.trim().length > 1;
  const expanded = open || searching;

  if (!ids) return null;

  return (
    <section className="category" id={category.id}>
      <h2>
        <button type="button" aria-expanded={expanded} onClick={() => setOpen(!open)}>
          <span className="chevron" aria-hidden="true" />
          <span className="title">{category.name}</span>
          <span className="count">
            {stats.finishedGroups}/{stats.totalGroups} finished
          </span>
          <span className="hours">
            {number(stats.completedHours)}/{number(stats.totalHours)} h
          </span>
        </button>
      </h2>
      {expanded &&
        ids.split(" ").map((id) => <GroupSection key={id} group={groupById.get(id)!} filters={filters} />)}
    </section>
  );
});
