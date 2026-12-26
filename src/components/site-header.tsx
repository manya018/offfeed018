import { Link, useRouterState } from "@tanstack/react-router";
import { Menu, Search, UserRound, ShoppingBag, Heart, Bell } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useStyleSpace } from "@/lib/style-space";
import { offfeedCartEventName, readOfffeedCart } from "@/lib/cart";
import { supabase } from "@/integrations/supabase/client";
import { getCustomerNotifications } from "@/lib/customer-notifications.functions";

const NOTIFICATION_SOUND_EVENT = "offfeed-notification-sound-change";
const NOTIFICATION_SOUND_KEY = "offfeed-notification-sound-enabled";

function playNotificationChime() {
  try {
    const AudioContextClass = window.AudioContext;
    if (!AudioContextClass) return;
    const audio = new AudioContextClass();
    if (audio.state === "suspended") void audio.resume();
    const now = audio.currentTime;
    // A quiet, rounded three-note "bloom" rather than a sharp alert.
    [523.25, 659.25, 783.99].forEach((frequency, index) => {
      const start = now + index * 0.16;
      const oscillator = audio.createOscillator();
      const overtone = audio.createOscillator();
      const gain = audio.createGain();
      const overtoneGain = audio.createGain();
      oscillator.type = "sine";
      overtone.type = "sine";
      oscillator.frequency.setValueAtTime(frequency, start);
      overtone.frequency.setValueAtTime(frequency * 2.01, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.045, start + 0.045);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.72);
      overtoneGain.gain.setValueAtTime(0.0001, start);
      overtoneGain.gain.exponentialRampToValueAtTime(0.008, start + 0.04);
      overtoneGain.gain.exponentialRampToValueAtTime(0.0001, start + 0.34);
      oscillator.connect(gain);
      overtone.connect(overtoneGain);
      gain.connect(audio.destination);
      overtoneGain.connect(audio.destination);
      oscillator.start(start);
      overtone.start(start);
      oscillator.stop(start + 0.75);
      overtone.stop(start + 0.36);
    });
    window.setTimeout(() => void audio.close(), 1500);
  } catch { /* Audio is optional and may be blocked by browser policy. */ }
}

const links = [
  { label: "Home", to: "/" as const },
  { label: "Discover", to: "/discover" as const },
  { label: "The EDIT", to: "/edit" as const },
  { label: "Explore", to: "/explore" as const },
  { label: "AR Studio", to: "/ar" as const },
  { label: "Create", to: "/create" as const },
  { label: "For Brands", to: "/for-brands/apply" as const },
  { label: "About", to: "/about" as const },
];

export function SiteHeader() {
  const [open, setOpen] = useState(false);
  const [bagCount, setBagCount] = useState(0);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const { space, setSpace } = useStyleSpace();
  const currentSearch = useRouterState({ select: (state) => state.location.search as { category?: string; view?: string } });
  const isHomeCollection = currentSearch.category === "home";
  useEffect(() => {
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let disposed = false;
    let refreshTimer: number | undefined;
    let soundEnabled = window.localStorage.getItem("offfeed-notification-sound-enabled") !== "false";
    const onSoundChange = (event: Event) => {
      soundEnabled = (event as CustomEvent<boolean>).detail;
    };
    window.addEventListener("offfeed-notification-sound-change", onSoundChange);
    const refreshNotifications = async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) { setUnreadNotifications(0); return; }
        const result = await getCustomerNotifications();
        setUnreadNotifications((result.notifications ?? []).filter((item: { read_at: string | null }) => !item.read_at).length);
      } catch { /* Keep the last known count during transient network errors. */ }
    };
    const connectRealtime = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (disposed || !user) return;
      if (channel) { void supabase.removeChannel(channel); channel = null; }
      channel = supabase.channel(`offfeed-notifications-${user.id}`)
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "customer_notifications", filter: `user_id=eq.${user.id}` }, (payload) => {
          void refreshNotifications();
          const incoming = payload.new as { title?: string; body?: string; data?: { url?: string } };
          const title = incoming.title || "OFFFEED update";
          const body = incoming.body || "You have a new notification.";
          toast(title, { description: body, duration: 6500 });
          if (soundEnabled) playNotificationChime();
          // If the tab is open but in the background, use the browser's notification
          // surface when permission has already been granted. Never prompt unexpectedly.
          if (document.visibilityState !== "visible" && "Notification" in window && Notification.permission === "granted") {
            const target = typeof incoming.data?.url === "string" && incoming.data.url.startsWith("/") ? incoming.data.url : "/notifications";
            void navigator.serviceWorker?.getRegistration().then((registration) => {
              if (registration) return registration.showNotification(title, {
                body,
                icon: "/favicon.ico",
                badge: "/favicon.ico",
                tag: `offfeed-foreground-${Date.now()}`,
                data: { url: target },
              });
            }).catch(() => undefined);
          }
        })
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "customer_notifications", filter: `user_id=eq.${user.id}` }, () => {
          void refreshNotifications();
        })
        .subscribe();
    };
    void refreshNotifications();
    void connectRealtime();
    // Keep the badge fresh if Realtime is temporarily disconnected or unavailable.
    refreshTimer = window.setInterval(() => { void refreshNotifications(); }, 20000);
    const { data: { subscription } } = supabase.auth.onAuthStateChange(() => {
      window.setTimeout(() => { void refreshNotifications(); void connectRealtime(); }, 0);
    });
    window.addEventListener("focus", refreshNotifications);
    return () => {
      disposed = true;
      if (refreshTimer) window.clearInterval(refreshTimer);
      if (channel) void supabase.removeChannel(channel);
      subscription.unsubscribe();
      window.removeEventListener("focus", refreshNotifications);
      window.removeEventListener("offfeed-notification-sound-change", onSoundChange);
    };
  }, []);
  useEffect(() => {
    const syncBag = () => setBagCount(readOfffeedCart().reduce((sum, item) => sum + item.quantity, 0));
    syncBag();
    window.addEventListener(offfeedCartEventName(), syncBag);
    window.addEventListener("storage", syncBag);
    return () => {
      window.removeEventListener(offfeedCartEventName(), syncBag);
      window.removeEventListener("storage", syncBag);
    };
  }, []);
  return (
    <header className="sticky top-0 z-50 border-b border-border/70 bg-background/90 backdrop-blur-xl">
      <div className="site-header-inner mx-auto flex h-20 w-full items-center justify-between px-5 lg:px-10">
        <Link to="/" className="site-header-logo shrink-0 font-display text-2xl font-semibold tracking-[0.14em]">OFFFEED</Link>
        <div className="site-header-spaces flex shrink-0 items-center gap-2" aria-label="Choose a collection">
          <div className="flex items-center rounded-full border border-border bg-card p-1">
            {(["her", "him"] as const).map((option) => (
              <Button key={option} asChild size="sm" variant={!isHomeCollection && space === option ? "default" : "ghost"} className="h-8 min-w-10 rounded-full px-2.5 text-xs font-semibold uppercase">
                <Link to="/discover" onClick={() => setSpace(option)} aria-pressed={!isHomeCollection && space === option}>{option === "her" ? "HER" : "HIM"}</Link>
              </Button>
            ))}
          </div>
          <Button asChild size="sm" variant={isHomeCollection ? "default" : "ghost"} className={`h-10 min-w-[88px] rounded-full px-4 text-xs font-semibold uppercase tracking-wide ${isHomeCollection ? "" : "border border-border bg-card text-muted-foreground hover:bg-accent"}`}>
            <Link to="/discover" search={{ category: "home" }} onClick={() => setSpace("home")} aria-pressed={isHomeCollection}>LIVING</Link>
          </Button>
        </div>
        <nav className="site-header-nav hidden min-w-0 items-center gap-8 lg:flex">
          {links.map((link) => link.label === "Home" ? <Link key={link.label} to={isHomeCollection ? "/discover" : "/"} {...(isHomeCollection ? { search: { category: "home" } } : {})} onClick={() => { if (isHomeCollection) setSpace("home"); }} className="text-sm text-muted-foreground transition-colors hover:text-foreground" activeProps={{ className: "text-foreground" }}>Home</Link> : <Link key={link.label} to={link.to} {...(link.label === "Discover" && isHomeCollection ? { search: { category: "home", view: "discover" } } : link.label === "The EDIT" && isHomeCollection ? { search: { collection: "home" } } : link.label === "Explore" && isHomeCollection ? { search: { space: "home" } } : link.label === "Create" && isHomeCollection ? { search: { space: "home" } } : {})} onClick={() => { if (link.label === "Discover" || link.label === "The EDIT" || link.label === "Explore" || link.label === "Create") setSpace(isHomeCollection ? "home" : space); }} className="text-sm text-muted-foreground transition-colors hover:text-foreground" activeProps={{ className: "text-foreground" }}>{link.label}</Link>)}
          <Link to="/sale" className="text-sm font-semibold text-primary transition-colors hover:text-foreground">SALE</Link>
          {!isHomeCollection && <><Link to="/discover" search={{ category: "jewellery" }} className="text-sm text-muted-foreground transition-colors hover:text-foreground">Jewellery</Link><Link to="/discover" search={{ category: "accessories" }} className="text-sm text-muted-foreground transition-colors hover:text-foreground">Accessories</Link></>}
        </nav>
        <div className="site-header-actions flex shrink-0 items-center gap-1.5">
          <Button variant="ghost" size="icon" aria-label="Search" className="hidden sm:inline-flex" asChild><Link to="/discover"><Search /></Link></Button>
          <Button variant="ghost" size="icon" aria-label={`Shopping bag, ${bagCount} items`} className="relative" asChild><Link to="/checkout"><ShoppingBag />{bagCount > 0 && <span className="absolute -right-1 -top-1 grid min-h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] leading-4 text-primary-foreground">{bagCount > 99 ? "99+" : bagCount}</span>}</Link></Button>
          <Button variant="ghost" size="icon" aria-label="Wishlist — liked looks" asChild><Link to="/wishlist"><Heart /></Link></Button>
          <Button variant="ghost" size="icon" aria-label={unreadNotifications ? `Notifications, ${unreadNotifications} unread` : "Notifications"} title="Notifications" className="relative" asChild><Link to="/notifications"><Bell />{unreadNotifications > 0 && <span className="absolute -right-1 -top-1 grid min-h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] leading-4 text-primary-foreground">{unreadNotifications > 99 ? "99+" : unreadNotifications}</span>}</Link></Button>
          <Button variant="ghost" size="icon" aria-label="Profile" asChild><Link to="/profile"><UserRound /></Link></Button>
          <Button className="site-header-cta hidden shrink-0 whitespace-nowrap px-4 sm:inline-flex" asChild><Link to="/discover">Get Off the Feed</Link></Button>
          <Button variant="ghost" size="icon" aria-label="Open navigation" className="lg:hidden" onClick={() => setOpen((value) => !value)}><Menu /></Button>
        </div>
      </div>
      {open && <nav className="border-t border-[#eadbd2] bg-[#fbf7f2] px-5 py-5 shadow-[0_18px_35px_-25px_rgba(70,45,35,0.35)] lg:hidden">
        <p className="mb-3 text-[10px] font-semibold uppercase tracking-[0.24em] text-[#9a7b70]">Explore OFFFEED</p>
        <div className="grid grid-cols-2 gap-2">{links.map((link) => <Link key={link.label} to={link.label === "Home" && isHomeCollection ? "/discover" : link.to} {...(link.label === "Home" && isHomeCollection ? { search: { category: "home" } } : link.label === "Discover" && isHomeCollection ? { search: { category: "home" } } : link.label === "The EDIT" && isHomeCollection ? { search: { collection: "home" } } : link.label === "Explore" && isHomeCollection ? { search: { space: "home" } } : link.label === "Create" && isHomeCollection ? { search: { space: "home" } } : {})} className="rounded-xl border border-[#eadbd2] bg-white/75 px-4 py-3 text-sm text-[#5f493f] transition hover:bg-white" onClick={() => { if (link.label === "Home" && isHomeCollection) setSpace("home"); if (link.label === "Discover" || link.label === "The EDIT" || link.label === "Explore" || link.label === "Create") setSpace(isHomeCollection ? "home" : space); setOpen(false); }}>{link.label}<span className="float-right text-[#b88a8b]">↗</span></Link>)}</div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Link to="/sale" className="col-span-2 rounded-xl bg-[#b45f67] px-4 py-3 text-sm font-semibold text-white" onClick={() => setOpen(false)}>SALE · Explore active offers ↗</Link>
          {!isHomeCollection && <><Link to="/discover" search={{ category: "jewellery" }} className="rounded-xl bg-[#f2e1df] px-4 py-3 text-sm text-[#76534f]" onClick={() => setOpen(false)}>Jewellery edit ↗</Link><Link to="/discover" search={{ category: "accessories" }} className="rounded-xl bg-[#e8eee4] px-4 py-3 text-sm text-[#536a56]" onClick={() => setOpen(false)}>Accessories edit ↗</Link></>}
          <Link to="/discover" search={{ category: "home" }} className="col-span-2 rounded-xl border border-[#d9c3a7] bg-[#f2e7d6] px-4 py-3 text-sm text-[#76563d]" onClick={() => { setSpace("home"); setOpen(false); }}>LIVING · The living edit ↗</Link>
        </div>
        <Link to="/checkout" className="mt-3 block rounded-xl border border-[#d9c8bd] bg-white px-4 py-3 text-sm text-[#5f493f]" onClick={() => setOpen(false)}>Shopping bag / Checkout</Link>
      </nav>}
    </header>
  );
}