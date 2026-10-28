
"use client";

import { useEffect, useRef, useState } from "react";

type FloatingHeart = {
  id: number;
  x: number;
  y: number;
  size: number;
  rotation: number;
  color: string;
};

const HEART_COLORS = [
  "#ff3158",
  "#ff5277",
  "#e91e63",
  "#ff7894",
  "#f43f5e",
  "#ff426d",
];

export default function HeartCursorTrail() {
  const [hearts, setHearts] = useState<FloatingHeart[]>([]);
  const nextId = useRef(0);
  const lastCreated = useRef(0);

  useEffect(() => {
    const handleMouseMove = (event: MouseEvent) => {
      const now = Date.now();

      // Prevent too many particles from being created.
      if (now - lastCreated.current < 45) return;

      lastCreated.current = now;

      const heart: FloatingHeart = {
        id: nextId.current++,
        x: event.clientX + (Math.random() - 0.5) * 20,
        y: event.clientY + (Math.random() - 0.5) * 16,
        size: 9 + Math.random() * 11,
        rotation: -25 + Math.random() * 50,
        color:
          HEART_COLORS[
            Math.floor(Math.random() * HEART_COLORS.length)
          ],
      };

      setHearts((previous) => [...previous.slice(-24), heart]);
    };

    window.addEventListener("mousemove", handleMouseMove, {
      passive: true,
    });

    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
    };
  }, []);

  return (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[100] overflow-hidden"
      >
        {hearts.map((heart) => (
          <span
            key={heart.id}
            className="swamy-floating-heart"
            style={{
              left: heart.x,
              top: heart.y,
              fontSize: heart.size,
              color: heart.color,
              transform: `translate(-50%, -50%) rotate(${heart.rotation}deg)`,
            }}
            onAnimationEnd={() => {
              setHearts((previous) =>
                previous.filter((item) => item.id !== heart.id)
              );
            }}
          >
            ♥
          </span>
        ))}
      </div>

      <style jsx global>{`
        .swamy-floating-heart {
          position: fixed;
          display: block;
          pointer-events: none;
          user-select: none;
          line-height: 1;
          font-family: Arial, sans-serif;
          font-weight: 900;
          opacity: 0;
          animation: swamy-heart-float 1.2s ease-out forwards;
          text-shadow:
            0 1px 0 rgba(255, 255, 255, 0.65),
            1px 2px 2px rgba(120, 0, 30, 0.35),
            0 4px 7px rgba(200, 0, 50, 0.2);
          will-change: transform, opacity;
        }

        @keyframes swamy-heart-float {
          0% {
            opacity: 0;
            scale: 0.45;
          }

          15% {
            opacity: 0.95;
            scale: 1.05;
          }

          35% {
            opacity: 0.9;
            scale: 0.9;
          }

          70% {
            opacity: 0.6;
            scale: 1.1;
          }

          100% {
            opacity: 0;
            scale: 0.65;
            translate: 0 -65px;
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .swamy-floating-heart {
            animation-duration: 0.4s;
          }
        }
      `}</style>
    </>
  );
}
