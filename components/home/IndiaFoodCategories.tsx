
import Link from "next/link";

const foodCategories = [
  {
    name: "Madugula Halwa",
    subtitle: "Our signature Andhra sweet",
    emoji: "🍮",
    status: "live",
    location: "Madugula · Andhra Pradesh",
    description: "Traditional taste from Andhra Pradesh.",
  },
  {
    name: "Indian Traditional Sweets",
    subtitle: "Famous sweets from every state",
    emoji: "🍬",
    status: "coming",
    location: "Across India",
    description: "Regional sweets and traditional mithai.",
  },
  {
    name: "Snacks & Savories",
    subtitle: "Traditional Indian snacks",
    emoji: "🥨",
    status: "coming",
    location: "Across India",
    description: "Namkeen, mixtures, murukku and more.",
  },
  {
    name: "Premium Dry Fruits",
    subtitle: "Nuts, dates and natural fruits",
    emoji: "🥜",
    status: "coming",
    location: "Across India",
    description: "Premium nuts and carefully sourced dry fruits.",
  },
  {
    name: "Rare Village Pulses",
    subtitle: "Traditional village legumes",
    emoji: "🫘",
    status: "coming",
    location: "Indian Villages",
    description: "Ulavalu, bobbarlu and native pulse varieties.",
  },
  {
    name: "Andhra Pickles",
    subtitle: "Authentic homemade pachallu",
    emoji: "🫙",
    status: "coming",
    location: "Andhra Pradesh",
    description: "Avakaya, gongura, usirikaya and more.",
  },
  {
    name: "Indian Regional Pickles",
    subtitle: "Pickles from different states",
    emoji: "🥭",
    status: "coming",
    location: "Across India",
    description: "Unique regional pickle varieties.",
  },
  {
    name: "Spices & Masalas",
    subtitle: "Traditional spice collections",
    emoji: "🌶️",
    status: "coming",
    location: "Across India",
    description: "Regional masalas and authentic spice powders.",
  },
  {
    name: "Millets & Traditional Grains",
    subtitle: "Native grains and millets",
    emoji: "🌾",
    status: "coming",
    location: "Indian Villages",
    description: "Ragi, jowar, korra and traditional grains.",
  },
  {
    name: "Forest & Tribal Foods",
    subtitle: "Special regional food products",
    emoji: "🍯",
    status: "coming",
    location: "Selected Regions",
    description: "Naturally sourced regional food products.",
  },
  {
    name: "Traditional Rice",
    subtitle: "Native rice varieties",
    emoji: "🍚",
    status: "coming",
    location: "Across India",
    description: "Traditional and regional rice varieties.",
  },
  {
    name: "Papad & Vadiyalu",
    subtitle: "Traditional homemade fryums",
    emoji: "🥠",
    status: "coming",
    location: "Across India",
    description: "Appadalu, vadiyalu and regional varieties.",
  },
  {
    name: "Traditional Podi",
    subtitle: "Village-style podi collections",
    emoji: "🥣",
    status: "coming",
    location: "South India",
    description: "Kandi podi, nuvvula podi and more.",
  },
  {
    name: "Organic & Natural Foods",
    subtitle: "Traditional natural products",
    emoji: "🌿",
    status: "coming",
    location: "Across India",
    description: "Selected natural and verified food products.",
  },
  {
    name: "Festival Gift Hampers",
    subtitle: "Special occasion collections",
    emoji: "🎁",
    status: "coming",
    location: "Swamy Foods",
    description: "Traditional food gift boxes and combo packs.",
  },
];

export default function IndiaFoodCategories() {
  return (
    <section
      id="india-food-categories"
      aria-label="Indian food categories"
      className="border-y border-[#e8d5ae] bg-[#fffaf0] px-4 py-12 sm:px-7 sm:py-16"
    >
      <div className="mx-auto max-w-[1450px]">
        <div className="mx-auto mb-9 max-w-3xl text-center">
          <span className="inline-flex rounded-full border border-[#d9b66b] bg-[#fff3dc] px-4 py-2 text-[10px] font-extrabold uppercase tracking-[0.22em] text-[#80501b] sm:text-xs">
            One Store · Many Indian Traditions
          </span>

          <h2 className="swamy-serif mt-4 text-3xl font-bold text-[#173b2b] sm:text-4xl lg:text-5xl">
            Discover India's Food Heritage
          </h2>

          <p className="mx-auto mt-3 max-w-2xl text-sm leading-7 text-[#715b46] sm:text-base">
            From Andhra's famous Madugula Halwa to traditional foods from
            every corner of India. Our journey is beginning, one region
            at a time.
          </p>
        </div>

        <div className="mb-7 flex flex-wrap items-center justify-center gap-3">
          <span className="inline-flex items-center gap-2 rounded-full bg-[#e6f4e9] px-4 py-2 text-xs font-bold text-[#176b35]">
            <span className="h-2 w-2 rounded-full bg-[#159447]" />
            Currently Available
          </span>

          <span className="inline-flex items-center gap-2 rounded-full bg-[#fff0d5] px-4 py-2 text-xs font-bold text-[#945b13]">
            <span className="h-2 w-2 rounded-full bg-[#d99a27]" />
            Coming Soon
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {foodCategories.map((category) => {
            const isLive = category.status === "live";

            const card = (
              <article
                className={`relative flex h-full min-h-[245px] flex-col overflow-hidden rounded-2xl border p-5 transition duration-300 ${
                  isLive
                    ? "border-[#c49a43] bg-gradient-to-br from-[#103d2b] to-[#09251b] text-white shadow-lg hover:-translate-y-1 hover:shadow-xl"
                    : "border-[#eadcc1] bg-white text-[#2c160d] hover:border-[#d5b36e] hover:shadow-md"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <span
                    className={`flex h-14 w-14 items-center justify-center rounded-2xl text-3xl ${
                      isLive ? "bg-white/10" : "bg-[#fff3dc]"
                    }`}
                    aria-hidden="true"
                  >
                    {category.emoji}
                  </span>

                  <span
                    className={`rounded-full px-3 py-1.5 text-[9px] font-black uppercase tracking-wider ${
                      isLive
                        ? "bg-[#d8f5df] text-[#176b35]"
                        : "bg-[#fff0d5] text-[#945b13]"
                    }`}
                  >
                    {isLive ? "● LIVE" : "COMING SOON"}
                  </span>
                </div>

                <div className="mt-5">
                  <p
                    className={`text-[10px] font-bold uppercase tracking-wider ${
                      isLive ? "text-[#f5cf76]" : "text-[#a06c2b]"
                    }`}
                  >
                    {category.location}
                  </p>

                  <h3
                    className={`mt-2 text-lg font-extrabold ${
                      isLive ? "text-white" : "text-[#253c2e]"
                    }`}
                  >
                    {category.name}
                  </h3>

                  <p
                    className={`mt-1 text-xs font-semibold ${
                      isLive ? "text-[#f6d99b]" : "text-[#876c50]"
                    }`}
                  >
                    {category.subtitle}
                  </p>

                  <p
                    className={`mt-3 text-xs leading-5 ${
                      isLive ? "text-white/75" : "text-[#786b5b]"
                    }`}
                  >
                    {category.description}
                  </p>
                </div>

                <div
                  className={`mt-auto flex items-center justify-between border-t pt-4 ${
                    isLive ? "border-white/15" : "border-[#eee4d3]"
                  }`}
                >
                  <span className="text-xs font-bold">
                    {isLive ? "Explore Collection" : "Preparing for Launch"}
                  </span>

                  <span className="text-lg" aria-hidden="true">
                    {isLive ? "→" : "🔒"}
                  </span>
                </div>
              </article>
            );

            return isLive ? (
              <Link
                key={category.name}
                href="/shop"
                className="block h-full rounded-2xl focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#c49a43]"
                aria-label={`Shop ${category.name}`}
              >
                {card}
              </Link>
            ) : (
              <div
                key={category.name}
                className="h-full cursor-not-allowed"
                aria-label={`${category.name}, coming soon`}
                aria-disabled="true"
              >
                {card}
              </div>
            );
          })}
        </div>

        <div className="mt-9 rounded-2xl border border-[#e5d2a9] bg-[#fff3dc] px-5 py-6 text-center sm:px-8">
          <p className="swamy-serif text-xl font-bold text-[#173b2b] sm:text-2xl">
            A Taste of India, Coming to Your Home
          </p>

          <p className="mx-auto mt-2 max-w-2xl text-xs leading-6 text-[#725a40] sm:text-sm">
            We are carefully building our regional supplier network.
            Each collection will become available after its products,
            suppliers, quality and stock are verified.
          </p>
        </div>
      </div>
    </section>
  );
}
