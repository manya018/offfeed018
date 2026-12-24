import { createFileRoute, Link } from "@tanstack/react-router";
import { Heart, LoaderCircle, Bookmark, Plus, Trash2, X, Layers } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { himLooks, looks, type Look } from "@/lib/offfeed-data";
import { readLikedLookIds, syncWishlistWithAccount, readReferenceInspirations, readSavedReferenceInspirationIds, getWishlistProducts } from "@/lib/look-collections";
import { readLikedProductIds } from "@/lib/look-collections";
import { supabase } from "@/integrations/supabase/client";
import { PublicProductCard } from "@/components/public-product-card";
import { createMoodboard, deleteMoodboard, readMoodboards, removeMoodboardItem, moodboardsEventName, type Moodboard } from "@/lib/moodboards";
import type { ProductWithBrand } from "@/lib/public-brand.functions";

export const Route = createFileRoute("/wishlist")({
  head: () => ({ meta: [{ title: "My Wishlist — OFFFEED" }, { name: "description", content: "Your liked products, looks and personal moodboards." }] }),
  component: WishlistPage,
});

function WishlistPage() {
  const [activeSection, setActiveSection] = useState<"liked" | "boards">("liked");
  const [liked, setLiked] = useState<Look[]>([]);
  const [likedProducts, setLikedProducts] = useState<ProductWithBrand[]>([]);
  const [loading, setLoading] = useState(true);
  const [referenceItems, setReferenceItems] = useState<ReturnType<typeof readReferenceInspirations>>([]);
  const [savedReferenceIds, setSavedReferenceIds] = useState<string[]>([]);
  const [likedReferenceIds, setLikedReferenceIds] = useState<string[]>([]);
  const [boards, setBoards] = useState<Moodboard[]>([]);
  const [boardName, setBoardName] = useState("");
  const [activeBoardId, setActiveBoardId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const result = await syncWishlistWithAccount();
      setLiked([...looks, ...himLooks].filter((look) => result.lookIds.includes(look.id)));
      setLikedProducts(await getWishlistProducts({ data: { productIds: result.productIds } }));
      setReferenceItems(readReferenceInspirations());
      setSavedReferenceIds(readSavedReferenceInspirationIds());
      setLikedReferenceIds(readLikedLookIds().filter((id) => id.startsWith("reference-")));
    } catch (error) {
      console.error("Wishlist sync failed:", error);
      const ids = readLikedLookIds();
      setLiked([...looks, ...himLooks].filter((look) => ids.includes(look.id)));
      setLikedProducts(await getWishlistProducts({ data: { productIds: readLikedProductIds() } }).catch(() => []));
      setReferenceItems(readReferenceInspirations());
      setSavedReferenceIds(readSavedReferenceInspirationIds());
      setLikedReferenceIds(ids.filter((id) => id.startsWith("reference-")));
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    void refresh();
    const syncBoards = () => setBoards(readMoodboards());
    syncBoards();
    const onUpdate = () => {
      const ids = readLikedLookIds();
      setLiked([...looks, ...himLooks].filter((look) => ids.includes(look.id)));
      setLikedProducts((current) => current.filter((product) => readLikedProductIds().includes(product.id)));
      setReferenceItems(readReferenceInspirations());
      setSavedReferenceIds(readSavedReferenceInspirationIds());
      setLikedReferenceIds(ids.filter((id) => id.startsWith("reference-")));
    };
    window.addEventListener("offfeed-wishlist-updated", onUpdate);
    window.addEventListener(moodboardsEventName(), syncBoards);
    const { data: { subscription } } = supabase.auth.onAuthStateChange(() => { window.setTimeout(() => void refresh(), 0); });
    return () => {
      window.removeEventListener("offfeed-wishlist-updated", onUpdate);
      window.removeEventListener(moodboardsEventName(), syncBoards);
      subscription.unsubscribe();
    };
  }, [refresh]);

  function addBoard() {
    const board = createMoodboard(boardName);
    if (!board) return;
    setBoardName("");
    setActiveBoardId(board.id);
    setBoards(readMoodboards());
  }

  const activeBoard = boards.find((board) => board.id === activeBoardId) ?? null;

  return <main className="mx-auto min-h-[70vh] max-w-6xl px-5 py-12 lg:px-10">
    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">Your personal edit</p>
    <h1 className="mt-2 font-display text-5xl">My Wishlist</h1>
    <p className="mt-3 text-muted-foreground">Everything you love, collected in one place.</p>

    <div className="mt-8 flex flex-wrap gap-2 border-b border-border pb-3">
      <button type="button" onClick={() => { setActiveSection("liked"); setActiveBoardId(null); }} className={`rounded-full px-5 py-2 text-sm font-medium transition ${activeSection === "liked" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground"}`}>Liked Products & Looks</button>
      <button type="button" onClick={() => { setActiveSection("boards"); setActiveBoardId(null); }} className={`rounded-full px-5 py-2 text-sm font-medium transition ${activeSection === "boards" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground"}`}>My Moodboards</button>
    </div>

    {activeSection === "liked" ? <>
      <section className="mt-9">
        <div className="flex items-center gap-2"><Heart className="size-5"/><h2 className="font-display text-3xl">Liked products</h2><span className="text-sm text-muted-foreground">({likedProducts.length})</span></div>
        {loading ? <div className="mt-6 flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin"/>Loading your wishlist…</div> : likedProducts.length ? <div className="mt-5 grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4">{likedProducts.map((product)=><PublicProductCard key={product.id} product={product}/>)}</div> : <p className="mt-4 text-sm text-muted-foreground">Products you heart will appear here.</p>}
      </section>
      <section className="mt-12 border-t border-border pt-8">
        <div className="flex items-center gap-2"><Heart className="size-5"/><h2 className="font-display text-3xl">Liked looks</h2><span className="text-sm text-muted-foreground">({liked.length})</span></div>
        {loading ? <div className="mt-5 text-sm text-muted-foreground">Loading your looks…</div> : liked.length ? <div className="mt-5 grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4">{liked.map((look)=><Link key={look.id} to="/look/$lookId" params={{lookId:look.id}} className="group block"><img src={look.image} alt={look.title} className="aspect-[3/4] w-full rounded-xl object-cover transition group-hover:opacity-90"/><p className="mt-2 text-xs uppercase tracking-wider text-primary">{look.aesthetic}</p><p className="mt-1 font-medium">{look.title}</p></Link>)}</div> : <p className="mt-4 text-sm text-muted-foreground">Looks you like will appear here. Tap the heart on any look to add it.</p>}
      </section>
      {(likedReferenceIds.length > 0 || savedReferenceIds.length > 0) && <section className="mt-12 border-t border-border pt-8">
        <h2 className="font-display text-3xl">Liked inspiration</h2>
        <p className="mt-2 text-sm text-muted-foreground">Jewellery and accessories references you’ve liked or saved for later.</p>
        <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {referenceItems.filter((item) => likedReferenceIds.includes(item.id) || savedReferenceIds.includes(item.id)).map((item) => <a key={item.id} href={`/discover?category=${item.category}`} className="group block"><img src={item.image} alt={item.title} loading="lazy" className="aspect-[4/5] w-full rounded-xl object-cover transition group-hover:opacity-90"/><p className="mt-2 text-sm font-medium">{item.title}</p><p className="mt-1 text-xs text-muted-foreground">{likedReferenceIds.includes(item.id) ? "♥ Liked" : "Saved for later"}</p></a>)}
        </div>
      </section>}
    </> : <section className="mt-9">
      {activeBoard ? <>
        <div className="mb-5 flex items-center justify-between gap-3">
          <div><button type="button" onClick={() => setActiveBoardId(null)} className="mb-2 text-xs text-muted-foreground hover:text-foreground">← All moodboards</button><h2 className="font-display text-3xl">{activeBoard.name}</h2><p className="mt-1 text-sm text-muted-foreground">{activeBoard.items.length} saved {activeBoard.items.length === 1 ? "item" : "items"}</p></div>
          <Button variant="outline" size="sm" onClick={() => { deleteMoodboard(activeBoard.id); setActiveBoardId(null); setBoards(readMoodboards()); }}><Trash2 className="mr-2 size-4"/>Delete board</Button>
        </div>
        {activeBoard.items.length ? <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">{activeBoard.items.map((item)=><article key={item.type + item.id} className="group relative min-w-0"><a href={item.href} className="block"><div className="aspect-[4/5] overflow-hidden rounded-xl bg-muted"><img src={item.image} alt={item.title} loading="lazy" className="size-full object-cover transition duration-500 group-hover:scale-[1.03]"/></div><p className="mt-2 text-xs text-muted-foreground">{item.subtitle}</p><h3 className="mt-1 text-sm font-medium">{item.title}</h3>{typeof item.price === "number" && <p className="mt-1 text-sm">₹{item.price.toLocaleString("en-IN")}</p>}</a><button type="button" aria-label={`Remove ${item.title} from moodboard`} onClick={() => { removeMoodboardItem(activeBoard.id,item.id,item.type); setBoards(readMoodboards()); }} className="absolute right-2 top-2 grid size-8 place-items-center rounded-full bg-background/90 shadow hover:bg-background"><X className="size-4"/></button></article>)}</div> : <div className="rounded-2xl border border-dashed border-border px-6 py-16 text-center"><Bookmark className="mx-auto size-8 text-primary"/><h3 className="mt-3 font-display text-2xl">Your board is ready</h3><p className="mt-2 text-sm text-muted-foreground">Save products and looks from Discover using the bookmark button.</p><Button className="mt-5" asChild><Link to="/discover">Find inspiration</Link></Button></div>}
      </> : <>
        <div className="flex flex-wrap items-end justify-between gap-4"><div><h2 className="font-display text-3xl">My Moodboards</h2><p className="mt-2 max-w-xl text-sm text-muted-foreground">Collect products and looks into your own edits, occasions and aesthetics.</p></div><Link to="/discover" className="text-sm font-medium text-primary underline underline-offset-4">Explore Discover ↗</Link></div>
        <div className="mt-6 flex max-w-lg gap-2"><input value={boardName} onChange={(event)=>setBoardName(event.target.value)} onKeyDown={(event)=>{if(event.key==="Enter")addBoard();}} maxLength={48} placeholder="Name your new moodboard…" className="h-11 min-w-0 flex-1 rounded-xl border border-input bg-background px-4 text-sm outline-none focus:ring-2 focus:ring-ring"/><Button onClick={addBoard} disabled={!boardName.trim()}><Plus className="mr-1 size-4"/>Create board</Button></div>
        {boards.length ? <div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">{boards.map((board)=><button key={board.id} type="button" onClick={()=>setActiveBoardId(board.id)} className="overflow-hidden rounded-2xl border border-border bg-card text-left transition hover:-translate-y-0.5 hover:shadow-lg"><div className="grid aspect-[16/9] grid-cols-2 gap-1 bg-muted">{board.items.slice(0,4).length ? board.items.slice(0,4).map((item)=><img key={item.type+item.id} src={item.image} alt="" className="size-full min-h-0 object-cover"/>) : <div className="col-span-2 grid place-items-center text-primary"><Layers className="size-8"/></div>}</div><div className="p-4"><h3 className="font-display text-2xl">{board.name}</h3><p className="mt-1 text-xs text-muted-foreground">{board.items.length} {board.items.length===1?"item":"items"}</p></div></button>)}</div> : <div className="mt-8 rounded-2xl border border-dashed border-border px-6 py-16 text-center"><Layers className="mx-auto size-9 text-primary"/><h3 className="mt-3 font-display text-2xl">Start collecting your style</h3><p className="mt-2 text-sm text-muted-foreground">Create your first moodboard, then add products and looks using the bookmark button.</p></div>}
      </>}
    </section>}
    <Button className="mt-10" asChild><Link to="/discover">Discover more on OFFFEED</Link></Button>
  </main>;
}
