"use client";

import { useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";

const foodTypes = [
  "Home-made sweets & halwa",
  "Traditional snacks & savouries",
  "Pickles, podis & masalas",
  "Home bakery & cakes",
  "Handmade chocolates & gifts",
  "Millets, organic & healthy foods",
  "Ready-to-cook / ready-to-eat foods",
  "Other home-made products",
];

export default function PartnerRegister() {
  const [name, setName] = useState("");
  const [business, setBusiness] = useState("");
  const [foodType, setFoodType] = useState(foodTypes[0]);
  const [description, setDescription] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("Andhra Pradesh");
  const [pincode, setPincode] = useState("");
  const [fssai, setFssai] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: {
          full_name: name,
          business_name: business,
          phone,
          account_type: "business_partner",
          partner_food_type: foodType,
          product_description: description,
          city,
          state,
          pincode,
          fssai_status_or_number: fssai,
          partner_application_status: "pending_review",
        },
        emailRedirectTo: `${window.location.origin}/partner-login`,
      },
    });
    setBusy(false);
    if (error) {
      setMsg(error.message);
      return;
    }
    setMsg(
      data.session
        ? "మీ partner application అందింది. Admin verification/approval తర్వాత partner dashboard ఉపయోగించవచ్చు."
        : "Registration request అందింది. మీ email verify చేసి, Admin approval కోసం వేచి ఉండండి."
    );
  }

  return (
    <main className="min-h-screen bg-[#f7f7f5] text-slate-900">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4 md:px-8">
          <Link href="/" className="leading-tight" aria-label="Madugula Halwa Swamy Foods home">
            <span className="block text-xl font-black tracking-tight text-emerald-950 md:text-2xl">MADUGULA HALWA</span>
            <span className="mt-1 block text-[10px] font-semibold uppercase tracking-[.24em] text-stone-500">SWAMY FOODS · PARTNER NETWORK</span>
          </Link>
          <Link href="/partner-login" className="rounded-xl border border-stone-300 px-4 py-2.5 text-sm font-bold transition hover:bg-stone-50">Partner Login</Link>
        </div>
      </header>

      <section className="relative overflow-hidden bg-[#123c2e] text-white">
        <div className="absolute inset-0 opacity-20" style={{ backgroundImage: "radial-gradient(circle at 15% 20%, #e9bd70 0, transparent 24%), radial-gradient(circle at 85% 70%, #8aa887 0, transparent 28%), linear-gradient(120deg, transparent 45%, #ffffff 46%, transparent 47%)" }} />
        <div className="relative mx-auto grid max-w-6xl gap-8 px-5 py-10 md:grid-cols-[1.15fr_.85fr] md:items-center md:px-8 md:py-16">
          <div className="max-w-2xl">
            <p className="inline-flex rounded-full border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-bold uppercase tracking-[.18em] text-amber-100">For home food & handmade food makers</p>
            <h1 className="mt-5 text-4xl font-black leading-tight md:text-6xl">Your kitchen.<br /><span className="text-amber-300">Your products.</span><br />More customers.</h1>
            <p className="mt-5 max-w-xl text-base leading-7 text-white/80 md:text-lg">మీ ఇంట్లో తయారుచేసే స్వీట్స్, స్నాక్స్, పచ్చళ్లు, హోమ్‌మేడ్ మరియు హ్యాండ్‌మేడ్ ఫుడ్ ప్రొడక్ట్స్‌ను మా వెబ్‌సైట్ ద్వారా ఎక్కువ మంది కస్టమర్లకు పరిచయం చేయండి.</p>
            <div className="mt-7 flex flex-wrap gap-3 text-sm font-semibold">
              <span className="rounded-full bg-white/10 px-4 py-2">✓ మీ products మీరే manage చేయండి</span>
              <span className="rounded-full bg-white/10 px-4 py-2">✓ Stock & availability control</span>
              <span className="rounded-full bg-white/10 px-4 py-2">✓ Admin-reviewed partner signup</span>
            </div>
          </div>
          <div className="rounded-3xl border border-white/15 bg-white/10 p-6 backdrop-blur-sm md:p-8">
            <p className="text-sm font-bold uppercase tracking-[.2em] text-amber-200">Partner with us</p>
            <h2 className="mt-3 text-2xl font-extrabold md:text-3xl">Turn your homemade food into a growing business.</h2>
            <p className="mt-3 leading-6 text-white/75">Apply online. After verification and approval, manage product listings, prices, stock and visibility from your partner account.</p>
            <div className="mt-6 grid grid-cols-3 gap-3 border-t border-white/15 pt-5 text-center">
              <div><span className="block text-2xl">🍯</span><span className="mt-1 block text-xs text-white/80">Homemade</span></div>
              <div><span className="block text-2xl">🥨</span><span className="mt-1 block text-xs text-white/80">Traditional</span></div>
              <div><span className="block text-2xl">🧺</span><span className="mt-1 block text-xs text-white/80">Handmade</span></div>
            </div>
          </div>
        </div>
      </section>

      <section className="relative mx-auto -mt-2 max-w-6xl px-4 pb-14 md:-mt-7 md:px-8">
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="rounded-3xl border border-stone-200 bg-white p-5 shadow-xl shadow-stone-900/5 md:p-9">
            <div className="border-b border-stone-100 pb-5">
              <p className="text-sm font-bold text-emerald-800">PARTNER REGISTRATION</p>
              <h2 className="mt-2 text-2xl font-black md:text-3xl">Let’s get your food business started</h2>
              <p className="mt-2 text-sm leading-6 text-stone-600">దయచేసి సరైన వివరాలు నమోదు చేయండి. మీ వివరాలను పరిశీలించిన తర్వాత Admin approval ఇస్తారు.</p>
            </div>
            <form onSubmit={submit} className="mt-6 grid gap-5 md:grid-cols-2">
              <label className="text-sm font-bold">Your full name *<input required autoComplete="name" className="mt-2 w-full rounded-xl border border-stone-300 px-4 py-3 font-normal outline-none transition focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/10" placeholder="Name of owner / maker" value={name} onChange={e => setName(e.target.value)} /></label>
              <label className="text-sm font-bold">Home food brand / business name *<input required className="mt-2 w-full rounded-xl border border-stone-300 px-4 py-3 font-normal outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/10" placeholder="Your brand or home kitchen name" value={business} onChange={e => setBusiness(e.target.value)} /></label>
              <label className="text-sm font-bold">What do you make? *<select required className="mt-2 w-full rounded-xl border border-stone-300 bg-white px-4 py-3 font-normal outline-none focus:border-emerald-700" value={foodType} onChange={e => setFoodType(e.target.value)}>{foodTypes.map(type => <option key={type}>{type}</option>)}</select></label>
              <label className="text-sm font-bold">Mobile number *<input required type="tel" inputMode="tel" pattern="[+]?[0-9]{10,15}" autoComplete="tel" className="mt-2 w-full rounded-xl border border-stone-300 px-4 py-3 font-normal outline-none focus:border-emerald-700" placeholder="10-digit mobile number" value={phone} onChange={e => setPhone(e.target.value)} /></label>
              <label className="text-sm font-bold">Email address *<input required type="email" autoComplete="email" className="mt-2 w-full rounded-xl border border-stone-300 px-4 py-3 font-normal outline-none focus:border-emerald-700" placeholder="you@example.com" value={email} onChange={e => setEmail(e.target.value)} /></label>
              <label className="text-sm font-bold">City / town *<input required autoComplete="address-level2" className="mt-2 w-full rounded-xl border border-stone-300 px-4 py-3 font-normal outline-none focus:border-emerald-700" placeholder="Your city or town" value={city} onChange={e => setCity(e.target.value)} /></label>
              <label className="text-sm font-bold">State *<select required className="mt-2 w-full rounded-xl border border-stone-300 bg-white px-4 py-3 font-normal outline-none focus:border-emerald-700" value={state} onChange={e => setState(e.target.value)}><option>Andhra Pradesh</option><option>Telangana</option><option>Karnataka</option><option>Tamil Nadu</option><option>Kerala</option><option>Maharashtra</option><option>Other Indian state</option></select></label>
              <label className="text-sm font-bold">PIN code *<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="postal-code" className="mt-2 w-full rounded-xl border border-stone-300 px-4 py-3 font-normal outline-none focus:border-emerald-700" placeholder="6-digit PIN code" value={pincode} onChange={e => setPincode(e.target.value)} /></label>
              <label className="text-sm font-bold md:col-span-2">Tell us about your products <span className="font-normal text-stone-500">(optional)</span><textarea rows={3} maxLength={1000} className="mt-2 w-full resize-y rounded-xl border border-stone-300 px-4 py-3 font-normal outline-none focus:border-emerald-700" placeholder="Example: homemade halwa, pickles, millet snacks; packaging sizes and specialities" value={description} onChange={e => setDescription(e.target.value)} /></label>
              <label className="text-sm font-bold md:col-span-2">FSSAI registration / licence details <span className="font-normal text-stone-500">(if applicable / available)</span><input className="mt-2 w-full rounded-xl border border-stone-300 px-4 py-3 font-normal outline-none focus:border-emerald-700" placeholder="Enter licence number or write 'Need guidance'" value={fssai} onChange={e => setFssai(e.target.value)} /><span className="mt-1 block text-xs font-normal text-stone-500">Food-business registration requirements depend on your activity and applicable rules. Do not enter Aadhaar or bank passwords here.</span></label>
              <label className="text-sm font-bold md:col-span-2">Create password *<div className="mt-2 flex overflow-hidden rounded-xl border border-stone-300 focus-within:border-emerald-700"><input required minLength={8} autoComplete="new-password" type={showPassword ? "text" : "password"} className="w-full px-4 py-3 font-normal outline-none" placeholder="At least 8 characters" value={password} onChange={e => setPassword(e.target.value)} /><button type="button" onClick={() => setShowPassword(v => !v)} aria-label={showPassword ? "Hide password" : "Show password"} className="min-w-20 px-3 text-sm font-bold text-emerald-900 hover:bg-emerald-50">{showPassword ? "Hide" : "👁 Show"}</button></div></label>
              <button disabled={busy} className="rounded-xl bg-[#176b4b] px-5 py-4 font-extrabold text-white shadow-lg shadow-emerald-950/10 transition hover:bg-[#10563b] disabled:cursor-not-allowed disabled:opacity-60 md:col-span-2">{busy ? "Submitting application…" : "Submit partner application →"}</button>
            </form>
            {msg && <p role="status" className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm leading-6 text-emerald-950">{msg}</p>}
            <p className="mt-6 text-sm text-stone-600">Already registered? <Link className="font-bold text-emerald-800 underline" href="/partner-login">Partner login</Link></p>
            <p className="mt-2 text-sm text-stone-600">Want to shop instead? <Link className="font-bold text-emerald-800 underline" href="/register">Retail customer signup</Link></p>
          </div>

          <aside className="space-y-4 lg:sticky lg:top-6">
            <div className="rounded-2xl border border-stone-200 bg-white p-5">
              <h3 className="text-lg font-extrabold">How it works</h3>
              <ol className="mt-4 space-y-4 text-sm">
                <li className="flex gap-3"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-100 font-black text-emerald-900">1</span><span><b>Register</b><span className="mt-1 block text-stone-600">Share your maker and food business details.</span></span></li>
                <li className="flex gap-3"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-100 font-black text-emerald-900">2</span><span><b>Verification</b><span className="mt-1 block text-stone-600">Our Admin reviews your application and any required compliance details.</span></span></li>
                <li className="flex gap-3"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-100 font-black text-emerald-900">3</span><span><b>List your products</b><span className="mt-1 block text-stone-600">After approval, manage prices, stock and product visibility.</span></span></li>
              </ol>
            </div>
            <div className="rounded-2xl bg-amber-50 p-5 text-sm leading-6 text-amber-950"><p className="font-extrabold">Before you apply</p><p className="mt-2">Use a working email and mobile number. Keep product photos, ingredient information, shelf-life and packaging details ready for review.</p></div>
            <p className="px-2 text-xs leading-5 text-stone-500">Submitting this form is an application only. It does not guarantee approval or immediate product listing.</p>
          </aside>
        </div>
      </section>
    </main>
  );
}
