"use client";

import { useEffect, useMemo, useState } from "react";
import Header from "@/components/layout/Header";
import ProductCard from "@/components/products/ProductCard";

type Product={id:string;name:string;description:string|null;price:number;image_url:string|null;stock:number|null;is_active:boolean|null;category?:string|null};
export default function ShopPage(){
  const [products,setProducts]=useState<Product[]>([]);
  const [loading,setLoading]=useState(true);
  const [query,setQuery]=useState("");
  const [category,setCategory]=useState("All");
  const [error,setError]=useState("");
  useEffect(()=>{
    const params = new URLSearchParams(window.location.search);
    const q = params.get("q") || "";
    const requestedCategory = params.get("category") || "All";
    setQuery(q);
    setCategory(requestedCategory);
    void (async()=>{try{const res=await fetch("/api/products",{cache:"no-store"});const json=await res.json();if(!res.ok||!json.success)throw new Error(json.error||"Could not load products");setProducts(json.products||[]);}catch(e){setError(e instanceof Error?e.message:"Unable to load products");}finally{setLoading(false);}})();
  },[]);
  const categories=["All",...Array.from(new Set(products.map(p=>p.category).filter((v):v is string=>Boolean(v))))];
  const filtered=useMemo(()=>products.filter(p=>p.is_active!==false&&(category==="All"||p.category===category)&&`${p.name} ${p.description||""} ${p.category||""}`.toLowerCase().includes(query.toLowerCase())),[products,category,query]);
  return <main className="min-h-screen bg-[#fffdf8]"><Header/><section className="bg-emerald-950 px-5 py-12 text-white md:py-16"><div className="mx-auto max-w-7xl"><p className="text-xs font-bold uppercase tracking-[.3em] text-amber-300">Made with tradition</p><h1 className="mt-3 text-4xl font-black md:text-5xl">Shop Madugula Halwa</h1><p className="mt-3 max-w-2xl text-emerald-100">Choose your favourite traditional sweet and have it delivered to your doorstep.</p></div></section><section className="mx-auto max-w-7xl px-4 py-10 md:px-6"><div className="mb-7 flex flex-wrap items-center justify-between gap-3"><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search products…" className="w-full max-w-md rounded-xl border border-stone-200 bg-white px-4 py-3"/><select value={category} onChange={e=>setCategory(e.target.value)} className="rounded-xl border border-stone-200 bg-white px-4 py-3">{categories.map(c=><option key={c} value={c}>{c}</option>)}</select></div>{loading?<p className="py-16 text-center">Loading products…</p>:error?<div className="rounded-xl bg-white p-6 text-red-700">{error}<p className="mt-2 text-sm text-stone-500">Confirm Supabase products table and environment variables.</p></div>:filtered.length===0?<div className="rounded-2xl border bg-white p-12 text-center"><h2 className="text-xl font-bold">No matching products</h2><p className="mt-2 text-stone-500">Try another search or category.</p></div>:<div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">{filtered.map(p=><ProductCard key={p.id} product={p}/>)}</div>}</section></main>
}
