/** The red number beside a menu link ("Approvals 12"). Nothing at 0. */
export default function NavCount({ n }: { n: number }) {
  if (n <= 0) return null;
  return (
    <span className="min-w-[22px] h-[22px] px-1.5 rounded-full text-xs font-bold flex items-center justify-center text-white" style={{ background: "var(--danger)" }} aria-label={`${n} waiting`}>
      {n > 99 ? "99+" : n}
    </span>
  );
}
