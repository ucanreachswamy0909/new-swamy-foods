import Link from "next/link";
import Header from "@/components/layout/Header";
import ProductCard from "@/components/products/ProductCard";
import HeartCursorTrail from "@/components/ui/HeartCursorTrail";
import MadugulaHalwaBook from "@/components/home/MadugulaHalwaBook";
import IndiaFoodCategories from "@/components/home/IndiaFoodCategories";
import { getProducts } from "@/lib/products";
import { getCategories } from "@/lib/categories";
import { getHomepageReviews } from "@/lib/homepage-data";
import HomeThemeToggle from "@/components/ui/HomeThemeToggle";

export const dynamic = "force-dynamic";

const WHATSAPP_URL =
  "https://wa.me/918328284650?text=" +
  encodeURIComponent("నమస్కారం! నాకు మాడుగుల హల్వా ఆర్డర్ చేయాలి.");

const CATEGORY_FALLBACK = [
  { name: "Normal Halwa", slug: "normal-halwa" },
  { name: "Kaju Halwa", slug: "kaju-halwa" },
  { name: "Badam Halwa", slug: "badam-halwa" },
  { name: "Mixed Dry Fruits", slug: "mixed-dry-fruits" },
  { name: "Organic Bellam", slug: "organic-bellam" },
];

function getCategoryName(category: any): string {
  return typeof category?.name === "string" && category.name.trim()
    ? category.name.trim()
    : "Sweet Collection";
}

function getCategoryImage(category: any, products: any[]): string {
  const image = [
    category?.image_url,
    category?.image,
    category?.image_path,
    category?.banner_url,
  ].find((value) => typeof value === "string" && value.trim());

  if (image) return image;

  const name = getCategoryName(category).toLowerCase();

  const product = products.find((item) => {
    const categoryName = String(item.category ?? "").toLowerCase();
    const productName = String(item.name ?? "").toLowerCase();

    return (
      categoryName === name ||
      productName.includes(name.replace(" halwa", ""))
    );
  });

  return product?.image_url || "/halwa-heritage-hero.webp";
}

export default async function Home() {
  const [products, categoriesFromDb, reviews] = await Promise.all([
    getProducts(),
    getCategories(),
    getHomepageReviews(),
  ]);

  const visibleProducts = (products ?? []).filter(
    (product: any) => product.is_active !== false
  );

  const categories = categoriesFromDb?.length
    ? [...categoriesFromDb]
        .sort(
          (a: any, b: any) =>
            Number(a.display_order ?? a.sort_order ?? 999) -
            Number(b.display_order ?? b.sort_order ?? 999)
        )
        .slice(0, 7)
    : CATEGORY_FALLBACK;

  return (
    <main className="swamy-home min-h-screen overflow-x-clip bg-[#fffaf0] text-[#2c160d]">
      <style>{`
        html.swamy-dark .swamy-home {
          background-color: #11100e !important;
          color: #f7f1e8 !important;
        }
        html.swamy-dark .swamy-home section[aria-label="Shop by category"],
        html.swamy-dark .swamy-home #trust-strip {
          background-color: #201b16 !important;
          border-color: #493a2a !important;
        }
        html.swamy-dark .swamy-home section[aria-label="Shop by category"] h2,
        html.swamy-dark .swamy-home section[aria-label="Shop by category"] a,
        html.swamy-dark .swamy-home section[aria-label="Shop by category"] span,
        html.swamy-dark .swamy-home #products h2,
        html.swamy-dark .swamy-home #products a,
        html.swamy-dark .swamy-home #products p,
        html.swamy-dark .swamy-home #products h3 {
          color: #f7e7ca !important;
        }
        html.swamy-dark .swamy-home #products > div > div > div {
          color: #f7f1e8;
        }
        html.swamy-dark .swamy-home #trust-strip span {
          color: #f7e7ca !important;
        }
        html.swamy-dark .swamy-home #trust-strip {
          border-color: #493a2a !important;
        }
        html.swamy-dark .swamy-home #products > div > div.rounded-2xl {
          background-color: #211c17 !important;
          border-color: #493a2a !important;
        }
        html.swamy-dark .swamy-home #products > div > div.rounded-2xl p {
          color: #ded4c7 !important;
        }
        @media (prefers-reduced-motion: reduce) {
          .swamy-home, .swamy-home * { transition-duration: 0.01ms !important; }
        }
      `}</style>

      <HomeThemeToggle />
      <HeartCursorTrail />
      <Header />

      {/* 1. FULL-WIDTH HERO BANNER */}
      <section className="swamy-heritage-hero relative isolate overflow-hidden text-white">
        <div className="swamy-hero-shade absolute inset-0 -z-10" />

        <div className="mx-auto flex min-h-[470px] max-w-[1500px] items-center px-5 py-12 sm:min-h-[530px] sm:px-8 lg:min-h-[590px] lg:px-12">
          <div className="relative z-10 max-w-3xl">
            <span className="inline-flex rounded-full border border-[#e7bd55] bg-black/35 px-4 py-2 text-xs font-bold text-[#ffdf8c] sm:text-sm">
              Taste the Tradition of Andhra
            </span>

            <p className="mt-6 text-xs font-bold uppercase tracking-[0.25em] text-[#f7c451] sm:text-sm">
              Authentic Andhra Sweet
            </p>

            <h1 className="swamy-serif mt-3 text-5xl font-bold leading-[0.98] text-[#fff0c2] sm:text-6xl lg:text-8xl">
              Authentic
              <span className="block text-[#f7bd48]">
                Madugula Halwa
              </span>
            </h1>

            <p className="mt-5 max-w-2xl text-lg font-semibold text-white sm:text-2xl">
              A Timeless Sweet from the Heart of Andhra Pradesh
            </p>

            <p className="mt-3 max-w-xl text-sm leading-6 text-white/90 sm:text-base sm:leading-7">
              Traditional taste. Pure ingredients. Homemade quality.
              Discover the heritage of Madugula Halwa, delivered to your home.
            </p>

            <div className="mt-7 flex flex-wrap gap-3">
              <Link
                href="/shop"
                className="inline-flex min-h-12 items-center justify-center gap-3 rounded-lg bg-[#f6bd45] px-7 py-3 font-extrabold text-[#2b1609] shadow-lg transition hover:-translate-y-0.5 hover:bg-[#ffcf65]"
              >
                Shop Now <span aria-hidden="true">→</span>
              </Link>

              <Link
                href="/shop"
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg border border-[#f9e7b0]/80 bg-black/30 px-6 py-3 font-bold text-white transition hover:bg-black/50"
              >
                Explore Gift Options →
              </Link>
            </div>

            <div className="mt-7 flex flex-wrap gap-x-5 gap-y-3 text-xs font-semibold text-[#ffe9b4] sm:text-sm">
              <span>✧ Traditional Recipe</span>
              <span>✧ Pure Ingredients</span>
              <span>✧ Hygienic Preparation</span>
            </div>
          </div>
        </div>
      </section>

      {/* 2. SHOP BY CATEGORY */}
      <section
        aria-label="Shop by category"
        className="border-y border-[#e8d5ae] bg-[#fff3dc]"
      >
        <div className="mx-auto max-w-[1450px] px-4 py-5 sm:px-7 sm:py-6">
          <div className="mb-4 flex items-end justify-between gap-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-[#9b5b16]">
                Find your favourite
              </p>
              <h2 className="swamy-serif mt-1 text-2xl font-bold sm:text-3xl">
                Shop by Category
              </h2>
            </div>

            <Link
              href="/shop"
              className="shrink-0 text-xs font-bold text-[#713b12] underline underline-offset-4 sm:text-sm"
            >
              View all products →
            </Link>
          </div>

          <div className="swamy-category-row flex gap-4 overflow-x-auto pb-2 sm:justify-between sm:gap-5">
            {categories.map((category: any) => {
              const name = getCategoryName(category);
              const slug =
                typeof category.slug === "string" && category.slug
                  ? category.slug
                  : name
                      .toLowerCase()
                      .replace(/[^a-z0-9]+/g, "-")
                      .replace(/^-|-$/g, "");

              return (
                <Link
                  key={String(category.id ?? slug)}
                  href={`/shop?category=${encodeURIComponent(name)}`}
                  className="group min-w-[100px] flex-1 text-center sm:min-w-[115px]"
                >
                  <span className="mx-auto block h-[82px] w-[82px] overflow-hidden rounded-full border-[3px] border-[#f0d7a3] bg-white p-1 shadow-sm transition group-hover:-translate-y-1 group-hover:border-[#c48a27] sm:h-[105px] sm:w-[105px]">
                    <img
                      src={getCategoryImage(category, visibleProducts)}
                      alt={name}
                      className="h-full w-full rounded-full object-cover"
                      loading="lazy"
                    />
                  </span>

                  <span className="mt-2 block text-xs font-extrabold leading-5 text-[#2c160d] sm:text-sm">
                    {name}
                  </span>
                </Link>
              );
            })}

            <Link
              href="/shop"
              className="group min-w-[100px] flex-1 text-center sm:min-w-[115px]"
            >
              <span className="mx-auto flex h-[82px] w-[82px] items-center justify-center rounded-full border-[3px] border-[#f0d7a3] bg-[#f9e3b4] text-3xl shadow-sm transition group-hover:-translate-y-1 sm:h-[105px] sm:w-[105px]">
                🎁
              </span>
              <span className="mt-2 block text-xs font-extrabold leading-5 text-[#2c160d] sm:text-sm">
                Gift Boxes
              </span>
            </Link>
          </div>
        </div>
      </section>

      {/* 3. INDIA FOOD HERITAGE CATEGORIES */}
      <IndiaFoodCategories />

      {/* 4. MADUGULA STORY */}
      <section
        id="our-story"
        className="swamy-story relative isolate overflow-hidden text-white"
      >
        <div className="absolute inset-0 -z-10 bg-gradient-to-r from-[#09251a]/95 via-[#102b1c]/90 to-[#09251a]/85" />

        <div className="mx-auto grid max-w-[1450px] gap-7 px-5 py-10 sm:px-8 sm:py-12 lg:grid-cols-[0.8fr_1.2fr] lg:items-center lg:px-12">
          <div className="max-w-xl">
            <p className="text-xs font-bold uppercase tracking-[0.25em] text-[#f2c55e]">
              A Sweet Story
            </p>

            <h2 className="swamy-serif mt-2 text-3xl font-bold leading-tight sm:text-4xl lg:text-5xl">
              Tradition from
              <span className="block italic text-[#f5c65e]">Madugula</span>
            </h2>

            <p className="mt-4 text-sm leading-7 text-white/90 sm:text-base">
              Discover the traditional taste of Madugula Halwa, made with care
              and inspired by Andhra Pradesh&apos;s rich food heritage.
            </p>

            <Link
              href="/shop"
              className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#f4bd45] px-5 py-3 text-sm font-extrabold text-[#2a1708] transition hover:bg-[#ffda7d]"
            >
              Know Our Story →
            </Link>
          </div>

          {/* FOUNDER AND AMMAVARI CARDS */}
          <div className="grid items-stretch gap-4 sm:grid-cols-2">
            <article className="flex h-full flex-col rounded-2xl border border-[#d6b75b]/60 bg-[#071b13]/75 p-4 sm:p-5">
              <div className="h-[240px] overflow-hidden rounded-xl border border-[#d6b75b]/40 bg-[#0b2117] sm:h-[290px]">
                <img
                  src="/swamy-founder.png"
                  alt="Founder of Swamy Foods"
                  className="h-full w-full object-cover object-top"
                  loading="lazy"
                />
              </div>

              <p className="mt-3 text-sm font-bold text-[#ffdf8c]">
                Founder / Owner
              </p>
              <h3 className="mt-1 text-lg font-bold">Muchakarla Swamy</h3>
              <p className="mt-2 text-xs leading-5 text-white/75">
                Swamy Foods — Madugula Halwa.
              </p>
            </article>

            <article className="flex h-full flex-col rounded-2xl border border-[#d6b75b]/60 bg-[#102b1c]/80 p-4 sm:p-5">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#f5c65e] sm:text-xs">
                Madugula · Andhra Pradesh
              </p>

              <h3 className="swamy-serif mt-2 text-xl font-bold leading-tight sm:text-2xl">
                Sri Modha Kondamma Ammavaru
              </h3>

              <div className="mt-3 h-[240px] overflow-hidden rounded-xl border border-[#d6b75b]/35 bg-[#0b2118] sm:h-[290px]">
                <img
                  src="/modha-kondamma-ammavaru.png"
                  alt="Sri Modha Kondamma Ammavaru"
                  className="h-full w-full object-cover object-[center_22%]"
                  loading="lazy"
                />
              </div>

              <p className="mt-2 text-xs leading-5 text-white/70">
                A part of the Swamy Foods heritage section.
              </p>
            </article>
          </div>
        </div>
      </section>

      {/* 5. OUR BEST SELLERS */}
      <section
        id="products"
        className="mx-auto max-w-[1450px] px-5 py-10 sm:px-8 sm:py-14 lg:px-12"
      >
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.22em] text-[#a5661e]">
              Made for sharing
            </p>
            <h2 className="swamy-serif mt-2 text-3xl font-bold sm:text-4xl">
              Our Best Sellers
            </h2>
          </div>

          <Link
            href="/shop"
            className="text-sm font-bold text-[#713b12] underline underline-offset-4"
          >
            View all products →
          </Link>
        </div>

        {visibleProducts.length === 0 ? (
          <div className="mt-7 rounded-2xl border border-[#ead9bb] bg-white p-7">
            <h3 className="text-lg font-bold">Products will appear here</h3>
            <p className="mt-2 text-sm text-stone-600">
              No active products were returned by the existing product query.
            </p>
          </div>
        ) : (
          <div className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {visibleProducts.slice(0, 4).map((product: any) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        )}
      </section>

      {/* 6. PREMIUM GIFT BOX BANNER */}
      <section className="swamy-final-cta mx-4 mb-10 overflow-hidden rounded-2xl border border-[#6f2a14] text-white shadow-xl sm:mx-7 lg:mx-auto lg:max-w-[1400px]">
        <div className="grid md:grid-cols-2">
          <div className="min-h-[230px] overflow-hidden">
            <img
              src="/halwa-gift-boxes.webp"
              alt="Traditional festive sweet gift boxes"
              className="h-full min-h-[230px] w-full object-cover"
              loading="lazy"
            />
          </div>

          <div className="flex flex-col items-start justify-center p-6 sm:p-9 lg:p-12">
            <p className="text-xs font-bold uppercase tracking-[0.22em] text-[#f6ca61]">
              Made for special moments
            </p>

            <h2 className="swamy-serif mt-3 text-3xl font-bold leading-tight sm:text-4xl">
              Make Your Occasions Sweeter
            </h2>

            <p className="mt-3 max-w-lg text-sm leading-6 text-white/90">
              Perfect for festivals, weddings, family celebrations and special
              occasions.
            </p>

            <Link
              href="/shop"
              className="mt-6 inline-flex min-h-11 items-center gap-3 rounded-lg bg-[#f4bd45] px-5 py-3 text-sm font-extrabold text-[#2a1708] transition hover:bg-[#ffda7d]"
            >
              Explore Gift Boxes →
            </Link>
          </div>
        </div>
      </section>

      {/* 7. TRUST STRIP */}
      <section id="trust-strip" className="border-y border-[#ead9bb] bg-[#fff3dc]">
        <div className="mx-auto grid max-w-[1400px] grid-cols-2 gap-4 px-5 py-5 sm:grid-cols-3 sm:px-8 lg:grid-cols-6">
          {[
            { icon: "♧", label: "Traditional Sweets" },
            { icon: "▧", label: "Product Details" },
            { icon: "□", label: "Pack Options" },
            { icon: "✓", label: "Secure Payments" },
            { icon: "↗", label: "Order Management" },
            { icon: "☏", label: "Customer Support" },
          ].map((item) => (
            <div key={item.label} className="flex items-center gap-3">
              <span
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#d6a343] text-xl text-[#7b4317]"
                aria-hidden="true"
              >
                {item.icon}
              </span>
              <span className="text-xs font-bold leading-5 text-[#422718] sm:text-sm">
                {item.label}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* 8. CUSTOMER REVIEWS */}
      <section
        id="reviews"
        className="bg-[#0b2d20] px-5 py-10 text-white sm:px-8 sm:py-14"
      >
        <div className="mx-auto max-w-[1400px]">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.22em] text-[#f4c65e]">
                Customer feedback
              </p>
              <h2 className="swamy-serif mt-2 text-3xl font-bold sm:text-4xl">
                What Our Customers Say
              </h2>
            </div>

            <Link
              href="/shop"
              className="text-sm font-bold text-[#ffdc88] underline underline-offset-4"
            >
              Explore products →
            </Link>
          </div>

          {reviews.length === 0 ? (
            <div className="mt-6 rounded-2xl border border-white/15 bg-white/5 p-6">
              <p className="font-semibold">
                Customer reviews will appear here when approved reviews are
                available.
              </p>
              <p className="mt-2 text-sm text-white/70">
                Only approved reviews from the existing review table are shown.
              </p>
            </div>
          ) : (
            <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {reviews.map((review) => (
                <article
                  key={review.id}
                  className="rounded-2xl bg-[#fffaf0] p-5 text-[#2c160d] shadow-lg"
                >
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-bold">
                      {review.display_name || "Customer"}
                    </p>

                    <span
                      className="text-sm tracking-wider text-[#b87518]"
                      aria-label={`${review.rating} out of 5 stars`}
                    >
                      {"★".repeat(review.rating)}
                      {"☆".repeat(5 - review.rating)}
                    </span>
                  </div>

                  {review.title && (
                    <h3 className="mt-3 font-bold">{review.title}</h3>
                  )}

                  {review.comment && (
                    <p className="mt-2 text-sm leading-6 text-stone-700">
                      {review.comment}
                    </p>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 9. FINAL ORDER CTA */}
      <section className="swamy-final-cta text-white">
        <div className="mx-auto flex max-w-[1400px] flex-col items-start justify-between gap-5 px-5 py-9 sm:px-8 md:flex-row md:items-center md:py-12">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.22em] text-[#f6cb63]">
              Taste the tradition of Andhra
            </p>

            <h2 className="swamy-serif mt-2 text-3xl font-bold sm:text-4xl">
              Taste the Tradition of Andhra
            </h2>

            <p className="mt-2 text-sm text-white/90">
              Order authentic Madugula Halwa online.
            </p>
          </div>

          <div className="flex flex-wrap gap-3">
            <Link
              href="/shop"
              className="inline-flex min-h-12 items-center rounded-lg bg-[#f4bd45] px-6 py-3 font-extrabold text-[#2a1708] hover:bg-[#ffda7d]"
            >
              Order Now →
            </Link>

            <a
              href={WHATSAPP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-12 items-center rounded-lg border border-white/40 px-5 py-3 font-bold hover:bg-white/10"
            >
              WhatsApp Us
            </a>
          </div>
        </div>
      </section>

      {/* 10. ONE HERITAGE BOOK — LAST CONTENT SECTION */}
      <MadugulaHalwaBook />

      {/* 11. FOOTER */}
      <footer id="contact" className="bg-[#160b06] text-white">
        <div className="mx-auto grid max-w-[1400px] gap-8 px-5 py-9 sm:px-8 md:grid-cols-3 lg:px-12">
          <div>
            <p className="swamy-serif text-2xl font-bold text-[#f8d985]">
              SWAMY FOODS
            </p>

            <p className="mt-1 text-sm font-semibold tracking-wide text-[#e8b54c]">
              MADUGULA HALWA
            </p>

            <p className="mt-4 max-w-sm text-sm leading-6 text-white/70">
              Explore traditional sweets and gift options through the Swamy
              Foods online store.
            </p>
          </div>

          <div>
            <h3 className="font-bold text-[#f8d985]">Quick Links</h3>

            <div className="mt-3 flex flex-col gap-2 text-sm text-white/75">
              <Link href="/">Home</Link>
              <Link href="/shop">Shop Sweets</Link>
              <Link href="/cart">Cart</Link>
              <Link href="/account">My Account</Link>
              <Link href="/login">Sign In</Link>
            </div>
          </div>

          <div>
            <h3 className="font-bold text-[#f8d985]">
              Contact Swamy Foods
            </h3>

            <div className="mt-3 flex flex-col gap-3 text-sm text-white/75">
              <a href="tel:+918499899868">Phone: +91 84998 99868</a>

              <a
                href={WHATSAPP_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                WhatsApp: +91 83282 84650
              </a>

              <a
                href="https://www.instagram.com/swamy_darling0909?cplk=MThkZmQzNnpxNGlpbg=="
                target="_blank"
                rel="noopener noreferrer"
              >
                Instagram
              </a>

              <a
                href="https://www.facebook.com/share/1ZBniFzaQH/"
                target="_blank"
                rel="noopener noreferrer"
              >
                Facebook
              </a>
            </div>
          </div>
        </div>

        <div className="border-t border-white/10 px-5 py-5 text-center text-xs text-white/55">
          © {new Date().getFullYear()} Swamy Foods · Madugula Halwa
        </div>
      </footer>
    </main>
  );
}