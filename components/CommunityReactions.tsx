import { plural } from "@/lib/kartoni";
import type { CommunityReaction } from "@/lib/community";

/**
 * Reakcije klijentkinja na poruku u Zajednici mobilne aplikacije: emotikon i
 * broj, pa koliko je osoba reagovalo. Admin /zajednica i /obavestenja.
 */
export default function CommunityReactions({ reactions, people }: { reactions: CommunityReaction[]; people: number }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {reactions.map((r) => (
        <span
          key={r.emoji}
          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-accent/10 border border-accent/20 text-[13px] font-poppins tabular-nums"
        >
          <span>{r.emoji}</span>
          <span className="text-foreground/75 font-semibold">{r.n}</span>
        </span>
      ))}
      <span className="text-[12px] font-poppins text-foreground/45 ml-1">
        {people > 0
          ? `${people} ${plural(people, "osoba je reagovala", "osobe su reagovale", "osoba je reagovalo")}`
          : "Još bez reakcija"}
      </span>
    </div>
  );
}
