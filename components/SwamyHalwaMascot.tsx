
"use client";

import { useEffect, useState } from "react";

const pages = [
  {
    no: "01",
    section: "ప్రథమ అధ్యాయము",
    englishTitle: "The Heritage of Madugula Halwa",
    title: "మాడుగుల హల్వా వైభవము",
    te: "ఆంధ్రప్రదేశ్‌లోని విశాఖపట్నం ప్రాంతంతో అనుబంధం కలిగిన మాడుగుల హల్వా, తన ప్రత్యేకమైన రంగు, చిక్కదనం, మధురమైన రుచితో ప్రసిద్ధి చెందింది. తరతరాలుగా తీపి వంటకాల అభిమానులను ఆకర్షించిన ఈ ప్రత్యేకమైన స్వీట్, మన ప్రాంతపు ఆహార సంస్కృతిలో ఒక గుర్తింపు పొందిన భాగం.",
    en: "Madugula Halwa is a distinctive traditional sweet associated with the Madugula region of Andhra Pradesh. Known for its rich colour, dense texture and memorable sweetness, it has earned a special place in the region's culinary heritage.",
  },
  {
    no: "02",
    section: "ద్వితీయ అధ్యాయము",
    englishTitle: "A Story Traced to Around 1890",
    title: "పూర్వకాలపు మధుర చరిత్ర",
    te: "ప్రచురిత వార్తా కథనాల ప్రకారం, మాడుగుల హల్వా ఆవిర్భావం సుమారు 1890 సంవత్సరానికి ఆపాదించబడింది. ఈ చరిత్రలో దంగేటి ధర్మారావు పేరు ప్రస్తావించబడుతుంది. స్థానికంగా ప్రారంభమైన ఈ తీపి వంటకం కాలక్రమేణా మాడుగుల ప్రాంతానికి గుర్తింపుగా మారింది.",
    en: "Published accounts trace the origins of Madugula Halwa to around 1890 and mention Dangeti Dharma Rao in its early history. What began as a local sweet gradually became a recognised speciality associated with Madugula.",
  },
  {
    no: "03",
    section: "తృతీయ అధ్యాయము",
    englishTitle: "The Identity of a Region",
    title: "మాడుగుల పేరుతో ముడిపడిన వారసత్వము",
    te: "మన దేశంలో ఎన్నో ప్రాంతాలు వాటి ప్రత్యేకమైన వంటకాల ద్వారా గుర్తింపు పొందాయి. మాడుగుల హల్వా కూడా అటువంటి ప్రత్యేకత కలిగిన తీపి పదార్థం. స్థానిక సంస్కృతి, వ్యాపార సంప్రదాయాలు, కుటుంబ జ్ఞాపకాలు కలిసి ఒక వంటకానికి ప్రత్యేకమైన గుర్తింపును అందిస్తాయి.",
    en: "Across India, many regions are recognised through their distinctive foods. Madugula Halwa is one such speciality. Local culture, traditional trade and family memories contribute to a food's identity and help preserve its connection with a particular region.",
  },
  {
    no: "04",
    section: "చతుర్థ అధ్యాయము",
    englishTitle: "The Art of Preparation",
    title: "ఓపికతో రూపుదిద్దుకునే కళ",
    te: "సంప్రదాయ హల్వా తయారీలో పదార్థాల ఎంపిక, మిశ్రమాన్ని సిద్ధం చేయడం, వేడిని నియంత్రించడం, నిరంతరం కలపడం వంటి అంశాలకు ప్రాధాన్యం ఉంటుంది. సరైన చిక్కదనం, రంగు, మెరుపు రావడంలో తయారీ విధానం కీలక పాత్ర పోషిస్తుంది. ప్రతి తయారీదారుడి అనుభవం, పదార్థాల నిష్పత్తులు, తయారీ పద్ధతులు భిన్నంగా ఉండవచ్చు.",
    en: "Traditional halwa-making places importance on ingredient selection, blending, heat control and continuous stirring. The preparation method influences the sweet's colour, consistency and glossy finish. Techniques and ingredient proportions may differ from one maker to another.",
  },
  {
    no: "05",
    section: "పంచమ అధ్యాయము",
    englishTitle: "Colour, Texture and Taste",
    title: "రంగు, చిక్కదనము, మధుర రుచులు",
    te: "మాడుగుల హల్వా ప్రత్యేకత దాని గాఢమైన గోధుమరంగు, మెరుస్తున్న ఉపరితలం, చిక్కని ఆకృతిలో కనిపిస్తుంది. కొన్ని రకాలలో జీడిపప్పు, బాదం వంటి డ్రై ఫ్రూట్స్ కూడా ఉపయోగిస్తారు. పదార్థాల ఎంపిక, తయారీ విధానం ఆధారంగా రుచి, ఆకృతి మారవచ్చు.",
    en: "Madugula Halwa is recognised for its deep amber-brown colour, glossy surface and rich texture. Some varieties include cashews, almonds or other dry fruits. Taste and consistency depend on the ingredients and the maker's preparation method.",
  },
  {
    no: "06",
    section: "షష్ఠ అధ్యాయము",
    englishTitle: "Traditional and Contemporary Varieties",
    title: "విభిన్న రుచుల సమాహారము",
    te: "సంప్రదాయ హల్వాతో పాటు, జీడిపప్పు హల్వా, బాదం హల్వా, మిక్స్‌డ్ డ్రై ఫ్రూట్స్ హల్వా వంటి రకాలు కూడా అందుబాటులో ఉండవచ్చు. బెల్లంతో తయారుచేసే ప్రత్యేక రకాలు కూడా కొన్ని చోట్ల కనిపిస్తాయి. స్వామీ ఫుడ్స్‌లో ప్రస్తుతం అందుబాటులో ఉన్న ఉత్పత్తుల వివరాలను షాప్ విభాగంలో పరిశీలించవచ్చు.",
    en: "Alongside traditional halwa, varieties may include cashew, almond and mixed dry-fruit halwa. Special versions made with jaggery are also available from some makers. Visit the Swamy Foods shop to explore the products currently offered.",
  },
  {
    no: "07",
    section: "సప్తమ అధ్యాయము",
    englishTitle: "A Sweetness Shared with Loved Ones",
    title: "పండుగలలో తీపి కానుక",
    te: "పండుగలు, కుటుంబ వేడుకలు, శుభకార్యాలు, ఆత్మీయుల కలయికల్లో తీపి పదార్థాలకు ప్రత్యేకమైన స్థానం ఉంటుంది. చక్కగా ప్యాక్ చేసిన హల్వా బాక్స్ కుటుంబ సభ్యులకు, స్నేహితులకు, అతిథులకు అందించగల అందమైన కానుక. సంప్రదాయ రుచులను పంచుకోవడం ద్వారా ప్రత్యేక సందర్భాలకు మధురమైన జ్ఞాపకాలను జోడించవచ్చు.",
    en: "Sweets have a special place in festivals, family gatherings, celebrations and visits with loved ones. A neatly packed box of halwa can make a thoughtful gift for family, friends and guests, adding a traditional touch to special occasions.",
  },
  {
    no: "08",
    section: "అష్టమ అధ్యాయము",
    englishTitle: "Swamy Foods — A Taste of Tradition",
    title: "సంప్రదాయ రుచిని మీ ఇంటికి",
    te: "మాడుగుల హల్వా చరిత్రను తెలుసుకున్న మీరు, స్వామీ ఫుడ్స్‌లో అందుబాటులో ఉన్న హల్వా రకాలు, బరువులు, ప్యాకేజింగ్ ఎంపికలను పరిశీలించండి. కుటుంబానికి, స్నేహితులకు లేదా ప్రత్యేక సందర్భాలకు సరిపోయే ఉత్పత్తిని ఎంచుకోండి. మాడుగుల హల్వా ప్రత్యేకతను మీ ఆత్మీయులతో పంచుకుంటూ, మన సంప్రదాయ తీపి వారసత్వాన్ని ముందుకు తీసుకెళ్లండి.",
    en: "Having discovered the story of Madugula Halwa, explore the varieties, pack sizes and packaging options available at Swamy Foods. Choose a product for your family, friends or a special occasion and share the sweetness of Andhra's culinary heritage.",
  },
];

export default function MadugulaHalwaBook() {
  const [current, setCurrent] = useState(0);
  const [autoPlay, setAutoPlay] = useState(false);
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    if (!autoPlay) return;

    const timer = window.setInterval(() => {
      setTurn((value) => value + 1);
      setCurrent((value) => (value + 1) % pages.length);
    }, 10000);

    return () => window.clearInterval(timer);
  }, [autoPlay]);

  function goTo(index: number) {
    setTurn((value) => value + 1);
    setCurrent(index);
  }

  function next() {
    goTo((current + 1) % pages.length);
  }

  function previous() {
    goTo((current - 1 + pages.length) % pages.length);
  }

  const page = pages[current];

  return (
    <section className="grandham" id="madugula-hal﻿wa-heritage">
      <header className="grandham-heading">
        <span className="grandham-overline">
          ॥ శ్రీ ॥ SWAMY FOODS ॥ శ్రీ ॥
        </span>
        <h2>మాడుగుల హల్వా చరిత్ర</h2>
        <p>The Heritage of Madugula Halwa</p>
        <div className="heading-ornament">❦ ❧ ❦</div>
      </header>

      <div className="manuscript-wrap">
        <div className="wooden-board">
          <div className="book-spine" aria-hidden="true">
            <span>॥</span>
            <span>✦</span>
            <span>॥</span>
          </div>

          <div className="leaf-cover">
            <div className="cover-ornament top-ornament">
              ❦ ॥ శ్రీ ॥ ❦
            </div>

            <div className="halwa-frame">
              <img
                src="/madugula-halwa-original.png"
                alt="మాడుగుల హల్వా — సంప్రదాయ హల్వా"
                className="halwa-image"
              />
            </div>

            <p className="cover-small">
              ఆంధ్రదేశపు మధుర వారసత్వము
            </p>

            <h3>మాడుగుల హల్వా</h3>

            <p className="cover-english">
              THE ANCIENT SWEET TRADITION
            </p>

            <div className="cover-seal">❦</div>

            <p className="cover-language">తెలుగు · ENGLISH</p>

            <div className="cover-ornament bottom-ornament">
              ❧ ❦ ❧ ❦ ❧
            </div>
          </div>

          <article
            key={`${page.no}-${turn}`}
            className={`palm-leaf ${
              turn % 2 === 0 ? "turn-forward" : "turn-back"
            }`}
            aria-live="polite"
          >
            <div className="leaf-holes" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>

            <div className="leaf-inner">
              <div className="leaf-topline">
                <span>॥ మాడుగుల హల్వా చరిత్ర ॥</span>
                <span>{page.no} / 08</span>
              </div>

              <div className="leaf-title-area">
                <span className="chapter-label">{page.section}</span>
                <h3>{page.title}</h3>
                <p className="leaf-english-title">{page.englishTitle}</p>
                <div className="leaf-divider">✦</div>
              </div>

              <div className="leaf-text telugu-text">
                <span className="language-heading">తెలుగు వివరణ</span>
                <p>{page.te}</p>
              </div>

              <div className="leaf-text english-text">
                <span className="language-heading">ENGLISH TRANSLATION</span>
                <p>{page.en}</p>
              </div>

              <div className="leaf-footer">
                <span>❦ సంప్రదాయమే సంపద ❦</span>
                <span>SWAMY FOODS</span>
              </div>
            </div>
          </article>
        </div>
      </div>

      <nav className="grandham-controls" aria-label="గ్రంథం పేజీలు">
        <button
          type="button"
          className="leaf-button"
          onClick={previous}
        >
          ❮ వెనుకటి పుట
        </button>

        <div className="leaf-dots">
          {pages.map((item, index) => (
            <button
              key={item.no}
              type="button"
              onClick={() => goTo(index)}
              className={current === index ? "selected" : ""}
              aria-label={`పుట ${index + 1}`}
              aria-current={current === index ? "page" : undefined}
            />
          ))}
        </div>

        <button
          type="button"
          className="leaf-button main-button"
          onClick={next}
        >
          తరువాతి పుట ❯
        </button>
      </nav>

      <div className="grandham-options">
        <button
          type="button"
          className="auto-button"
          onClick={() => setAutoPlay((value) => !value)}
        >
          {autoPlay ? "Ⅱ పుటల మార్పు ఆపండి" : "▶ స్వయంచాలక పఠనం"}
        </button>
        <span>
          పుట {current + 1} / {pages.length}
        </span>
      </div>

      <p className="grandham-note">
        చరిత్రకు సంబంధించిన వివరాలు ప్రచురిత కథనాల ఆధారంగా సంక్షిప్తంగా
        అందించబడ్డాయి. తయారీ విధానాలు తయారీదారులను బట్టి మారవచ్చు.
        <br />
        Historical details are summarised from published accounts; preparation
        methods may vary by maker.
      </p>

      <style jsx>{`
        .grandham {
          --leaf: #ead6a4;
          padding: 70px 18px 60px;
          overflow: hidden;
          color: #4b2b16;
          background:
            radial-gradient(
              ellipse at top,
              rgba(255, 248, 222, 0.95),
              transparent 58%
            ),
            #d7c19a;
        }

        .grandham-heading {
          max-width: 850px;
          margin: 0 auto 35px;
          text-align: center;
        }

        .grandham-overline {
          color: #755025;
          font-family: Georgia, serif;
          font-size: 11px;
          font-weight: 800;
          letter-spacing: 3px;
        }

        .grandham-heading h2 {
          margin: 14px 0 4px;
          color: #4a2a15;
          font-family: "Noto Serif Telugu", "Nirmala UI", serif;
          font-size: clamp(30px, 5vw, 46px);
          font-weight: 900;
          line-height: 1.7;
        }

        .grandham-heading > p {
          margin: 0;
          color: #835d30;
          font-family: Georgia, serif;
          font-size: 19px;
          font-style: italic;
        }

        .heading-ornament {
          margin-top: 15px;
          color: #a47736;
          letter-spacing: 8px;
        }

        .manuscript-wrap {
          max-width: 1120px;
          margin: 0 auto;
          perspective: 1800px;
        }

        .wooden-board {
          position: relative;
          display: grid;
          grid-template-columns: minmax(0, 0.86fr) minmax(0, 1.14fr);
          min-height: 590px;
          padding: 17px;
          border: 7px double #8b5b2e;
          border-radius: 5px;
          background:
            repeating-linear-gradient(
              4deg,
              #75421e 0,
              #75421e 3px,
              #86532a 4px,
              #63391d 7px
            );
          box-shadow:
            0 28px 55px rgba(53, 31, 13, 0.3),
            inset 0 0 0 3px #bd8c4e,
            inset 0 0 18px rgba(24, 11, 4, 0.6);
          transform-style: preserve-3d;
        }

        .book-spine {
          position: absolute;
          z-index: 5;
          top: 7px;
          bottom: 7px;
          left: calc(17px + 43%);
          display: flex;
          width: 25px;
          flex-direction: column;
          align-items: center;
          justify-content: space-around;
          border-right: 2px solid #b8894c;
          border-left: 2px solid #422510;
          background: linear-gradient(90deg, #4a2914, #996632 42%, #573016);
          color: #f2d79d;
          font-size: 13px;
          pointer-events: none;
        }

        .leaf-cover,
        .palm-leaf {
          position: relative;
          min-width: 0;
          overflow: hidden;
          background-color: var(--leaf);
          background-image:
            repeating-linear-gradient(
              0deg,
              transparent 0,
              transparent 27px,
              rgba(120, 80, 35, 0.1) 28px,
              transparent 29px
            ),
            radial-gradient(ellipse at 50% 20%, #fff0c9, #ddc28a);
          box-shadow: inset 0 0 22px rgba(95, 54, 19, 0.2);
        }

        .leaf-cover {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: space-between;
          padding: 26px 30px;
          border: 1px solid #b88b4b;
          text-align: center;
        }

        .cover-ornament {
          width: 100%;
          color: #8c5e2d;
          font-size: 12px;
          letter-spacing: 3px;
        }

        .halwa-frame {
          width: 100%;
          max-width: 370px;
          padding: 7px;
          border: 3px double #a47a3c;
          background: #f5e0a6;
          box-shadow: 0 8px 17px rgba(69, 42, 17, 0.25);
        }

        .halwa-image {
          display: block;
          width: 100%;
          aspect-ratio: 1.12 / 1;
          object-fit: cover;
          object-position: center;
          border: 1px solid #c6a36b;
        }

        .cover-small {
          margin: 15px 0 0;
          color: #6f461f;
          font-family: "Noto Serif Telugu", "Nirmala UI", serif;
          font-size: 12px;
          font-weight: 700;
          line-height: 1.9;
        }

        .leaf-cover h3 {
          margin: 5px 0;
          color: #4b2a13;
          font-family: "Noto Serif Telugu", "Nirmala UI", serif;
          font-size: clamp(29px, 4vw, 43px);
          font-weight: 900;
          line-height: 1.7;
          text-shadow: 0 1px 0 #fff0c8;
        }

        .cover-english {
          margin: 0;
          color: #79532a;
          font-family: Georgia, serif;
          font-size: 10px;
          font-weight: 800;
          letter-spacing: 2px;
        }

        .cover-seal {
          display: grid;
          width: 42px;
          height: 42px;
          place-items: center;
          margin-top: 12px;
          border: 1px solid #a7793c;
          border-radius: 50%;
          color: #8c5d2c;
          font-size: 22px;
        }

        .cover-language {
          margin-top: 12px;
          color: #704a23;
          font-size: 11px;
          font-weight: 800;
          letter-spacing: 2px;
        }

        .palm-leaf {
          display: flex;
          border: 1px solid #bd9557;
          transform-origin: left center;
          backface-visibility: hidden;
        }

        .palm-leaf.turn-forward {
          animation: leafForward 650ms ease both;
        }

        .palm-leaf.turn-back {
          animation: leafBackward 650ms ease both;
        }

        .leaf-holes {
          display: flex;
          width: 25px;
          flex: 0 0 25px;
          flex-direction: column;
          align-items: center;
          justify-content: space-evenly;
          border-right: 1px solid rgba(107, 70, 31, 0.3);
          background: rgba(148, 103, 48, 0.12);
        }

        .leaf-holes span {
          width: 8px;
          height: 8px;
          border: 1px solid #99703d;
          border-radius: 50%;
          background: #68451f;
          box-shadow: inset 0 1px 2px #2f1b0b;
        }

        .leaf-inner {
          display: flex;
          min-width: 0;
          flex: 1;
          flex-direction: column;
          padding: 24px 27px 18px;
        }

        .leaf-topline,
        .leaf-footer {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          color: #79542c;
          font-family: "Noto Serif Telugu", "Nirmala UI", serif;
          font-size: 10px;
          font-weight: 800;
        }

        .leaf-topline {
          padding-bottom: 12px;
          border-bottom: 1px solid rgba(130, 87, 38, 0.4);
        }

        .leaf-title-area {
          padding-top: 25px;
        }

        .chapter-label {
          display: inline-block;
          padding: 5px 11px;
          border: 1px solid rgba(139, 94, 40, 0.5);
          border-radius: 2px;
          color: #6d471e;
          font-family: "Noto Serif Telugu", "Nirmala UI", serif;
          font-size: 11px;
          font-weight: 800;
        }

        .leaf-title-area h3 {
          margin: 15px 0 4px;
          color: #432512;
          font-family: "Noto Serif Telugu", "Nirmala UI", serif;
          font-size: clamp(24px, 2.6vw, 31px);
          font-weight: 900;
          line-height: 1.8;
          overflow-wrap: anywhere;
        }

        .leaf-english-title {
          margin: 0;
          color: #80582d;
          font-family: Georgia, serif;
          font-size: 17px;
          font-weight: 700;
          line-height: 1.5;
        }

        .leaf-divider {
          display: flex;
          align-items: center;
          gap: 12px;
          margin: 18px 0;
          color: #96692e;
        }

        .leaf-divider::before,
        .leaf-divider::after {
          height: 1px;
          flex: 1;
          background: rgba(130, 87, 38, 0.4);
          content: "";
        }

        .leaf-text {
          margin-bottom: 18px;
        }

        .language-heading {
          display: block;
          margin-bottom: 8px;
          color: #754a20;
          font-family: "Noto Serif Telugu", "Nirmala UI", serif;
          font-size: 11px;
          font-weight: 900;
          letter-spacing: 1px;
        }

        .leaf-text p {
          margin: 0;
          color: #432e1b;
          font-family: "Noto Serif Telugu", "Nirmala UI", sans-serif;
          font-size: 14px;
          font-weight: 500;
          line-height: 2.1;
          overflow-wrap: anywhere;
        }

        .english-text {
          padding-top: 14px;
          border-top: 1px dashed rgba(130, 87, 38, 0.45);
        }

        .english-text p {
          font-family: Georgia, serif;
          font-size: 13px;
          line-height: 1.9;
        }

        .leaf-footer {
          margin-top: auto;
          padding-top: 14px;
          border-top: 1px solid rgba(130, 87, 38, 0.4);
          font-size: 9px;
        }

        .grandham-controls {
          display: flex;
          align-items: center;
          justify-content: center;
          flex-wrap: wrap;
          gap: 20px;
          margin-top: 27px;
        }

        .leaf-button {
          min-height: 44px;
          padding: 0 18px;
          border: 2px solid #70441e;
          border-radius: 3px;
          background: linear-gradient(#f2dfb2, #d7b57a);
          color: #4a2b14;
          cursor: pointer;
          font-family: "Noto Serif Telugu", "Nirmala UI", serif;
          font-size: 12px;
          font-weight: 900;
          box-shadow: 0 3px 0 #83582e;
          transition: transform 150ms ease;
        }

        .leaf-button:hover {
          transform: translateY(-2px);
        }

        .main-button {
          background: linear-gradient(#72502b, #422512);
          color: #fff0ca;
        }

        .leaf-dots {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 9px;
        }

        .leaf-dots button {
          width: 10px;
          height: 10px;
          padding: 0;
          border: 1px solid #9a713c;
          border-radius: 50%;
          background: #c4a16b;
          cursor: pointer;
        }

        .leaf-dots button.selected {
          transform: scale(1.35);
          background: #533019;
          box-shadow: 0 0 0 3px rgba(137, 91, 38, 0.18);
        }

        .grandham-options {
          display: flex;
          align-items: center;
          justify-content: center;
          flex-wrap: wrap;
          gap: 18px;
          margin-top: 18px;
          color: #694824;
          font-size: 12px;
        }

        .auto-button {
          padding: 8px 13px;
          border: 1px solid #9d7948;
          border-radius: 3px;
          background: #ead5a5;
          color: #51321a;
          cursor: pointer;
          font-size: 11px;
          font-weight: 800;
        }

        .grandham-note {
          max-width: 850px;
          margin: 26px auto 0;
          color: #5d452b;
          font-size: 11px;
          line-height: 2;
          text-align: center;
        }

        @keyframes leafForward {
          0% {
            opacity: 0.65;
            transform: rotateY(-12deg);
            box-shadow: inset 12px 0 18px rgba(63, 37, 15, 0.2);
          }
          60% {
            opacity: 1;
            transform: rotateY(3deg);
          }
          100% {
            opacity: 1;
            transform: rotateY(0);
            box-shadow: inset 0 0 0 transparent;
          }
        }

        @keyframes leafBackward {
          0% {
            opacity: 0.65;
            transform: rotateY(12deg);
            box-shadow: inset -12px 0 18px rgba(63, 37, 15, 0.2);
          }
          60% {
            opacity: 1;
            transform: rotateY(-3deg);
          }
          100% {
            opacity: 1;
            transform: rotateY(0);
            box-shadow: inset 0 0 0 transparent;
          }
        }

        @media (max-width: 760px) {
          .grandham {
            padding: 45px 10px;
          }

          .wooden-board {
            grid-template-columns: 1fr;
            gap: 10px;
            padding: 9px;
          }

          .book-spine {
            display: none;
          }

          .leaf-cover {
            min-height: 470px;
            padding: 22px 18px;
          }

          .halwa-frame {
            max-width: 320px;
          }

          .leaf-cover h3 {
            font-size: 32px;
          }

          .palm-leaf {
            min-height: 520px;
          }

          .leaf-holes {
            width: 18px;
            flex-basis: 18px;
          }

          .leaf-inner {
            padding: 20px 16px 16px;
          }

          .leaf-topline,
          .leaf-footer {
            font-size: 8px;
          }

          .leaf-title-area {
            padding-top: 20px;
          }

          .leaf-title-area h3 {
            font-size: 25px;
          }

          .leaf-english-title {
            font-size: 16px;
          }

          .leaf-text p {
            font-size: 14px;
            line-height: 2;
          }

          .english-text p {
            font-size: 12px;
          }

          .grandham-controls {
            gap: 13px;
          }

          .leaf-button {
            padding: 0 12px;
            font-size: 11px;
          }

          .leaf-dots {
            order: 3;
            width: 100%;
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .palm-leaf.turn-forward,
          .palm-leaf.turn-back {
            animation: none;
          }

          .leaf-button {
            transition: none;
          }
        }
      `}</style>
    </section>
  );
}
