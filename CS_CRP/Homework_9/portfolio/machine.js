"use strict";

/* The Aoun Machine – keypad navigation for Homework 8.
   Type a code (A1, A2, B1, B2): the spiral turns, the item drops
   into the tray, and the tray item links to that page. */

// My Homework 7 site (the hosted Homework 6 game)
const HOMEWORK_7_URL = "https://aoungazipura.github.io/Heuser/CS_CRP/Homework_6/";

// Which code vends which page
const SLOTS = {
  A1: { page: "about.html",        label: "About me" },
  A2: { page: "achievements.html", label: "Achievements" },
  B1: { page: "aspirations.html",  label: "Aspirations" },
  B2: { page: HOMEWORK_7_URL,      label: "Mango game" },
};

const machine  = document.getElementById("machine");
const display  = document.getElementById("display");
const tray     = document.getElementById("tray");
const trayItem = document.getElementById("trayItem");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

let code = "";      // what has been typed so far
let busy = false;   // true while an item is falling

function setDisplay(text, mood = "") {
  display.textContent = text;
  display.dataset.mood = mood;
}

// Replay a one-off machine animation ("shake" or "bump")
function jolt(cls) {
  machine.classList.remove("shake", "bump");
  void machine.offsetWidth;            // restart the animation
  machine.classList.add(cls);
}
machine.addEventListener("animationend", (e) => {
  if (e.target === machine) machine.classList.remove("shake", "bump");
});

function press(key) {
  if (busy) return;
  if (key === "CLR")  { code = ""; setDisplay("TYPE A CODE"); return; }
  if (key === "COIN") { setDisplay("NO COINS NEEDED :)", "hint"); return; }
  if (key === "OK") {
    if (code.length < 2) { setDisplay("CODE FIRST, E.G. A1", "error"); jolt("shake"); return; }
    busy = true;
    vend();
    return;
  }
  if (/^[A-C]$/.test(key)) {
    code = key;                        // a letter starts a new code
  } else if (code.length === 1) {
    code += key;                       // a number completes it
  } else {
    code = "";
    setDisplay("LETTER FIRST", "error");
    return;
  }
  setDisplay(code.length === 1 ? code + "_" : code);
  if (code.length === 2) {             // full code: vend automatically
    busy = true;
    setTimeout(vend, 250);
  }
}

function vend() {
  const slot = SLOTS[code];
  if (!slot) {
    setDisplay(`${code} SOLD OUT :(`, "error");
    jolt("shake");
    code = "";
    busy = false;
    return;
  }

  // Clear any item already waiting in the tray
  trayItem.classList.add("hidden");
  tray.classList.remove("ready");
  setDisplay(`VENDING ${code}…`);

  const slotEl = document.querySelector(`.slot[data-code="${code}"]`);
  const itemEl = slotEl.querySelector(".item");
  slotEl.classList.add("spinning");

  // A copy of the item falls from its slot to the tray
  const from = itemEl.getBoundingClientRect();
  const to = tray.getBoundingClientRect();
  const clone = itemEl.cloneNode(true);
  clone.classList.add("falling");
  Object.assign(clone.style, {
    position: "fixed", left: from.left + "px", top: from.top + "px",
    width: from.width + "px", height: from.height + "px", margin: "0", zIndex: "50",
  });
  document.body.appendChild(clone);
  itemEl.style.visibility = "hidden";

  const dx = to.left + to.width / 2 - (from.left + from.width / 2);
  const dy = to.top + to.height / 2 - (from.top + from.height / 2);

  const fall = clone.animate([
    { transform: "translate(0, 0) rotate(0deg)" },
    { transform: "translate(0, 14px) rotate(-10deg)", offset: 0.25 },   // tips off the spiral
    { transform: `translate(${dx}px, ${dy}px) rotate(160deg)`, offset: 0.8 },
    { transform: `translate(${dx}px, ${dy - 18}px) rotate(172deg)`, offset: 0.9 },  // bounce
    { transform: `translate(${dx}px, ${dy}px) rotate(180deg)` },
  ], { duration: reducedMotion ? 10 : 1300, easing: "ease-in" });

  fall.onfinish = () => {
    clone.remove();
    slotEl.classList.remove("spinning");
    jolt("bump");

    // Restock the slot with a little drop-in animation
    itemEl.style.visibility = "";
    itemEl.classList.add("restock");
    itemEl.addEventListener("animationend", () => itemEl.classList.remove("restock"), { once: true });

    // The item in the tray is a real link to the page
    trayItem.href = slot.page;
    trayItem.textContent = `Take: ${slot.label} →`;
    trayItem.classList.remove("hidden");
    tray.classList.add("ready");
    setDisplay("TAKE YOUR ITEM ↓");
    code = "";
    busy = false;
  };
}

// Keypad buttons
document.querySelectorAll(".key").forEach((btn) => {
  btn.addEventListener("click", () => press(btn.dataset.key));
});

// Physical keyboard: A/B/C, 1/2/3, Enter = OK, Backspace/Esc = CLR
document.addEventListener("keydown", (e) => {
  if (e.target.matches("button, a") && (e.key === "Enter" || e.key === " ")) return;
  let key = e.key.toUpperCase();
  if (key === "ENTER") key = "OK";
  if (key === "BACKSPACE" || key === "ESCAPE") key = "CLR";
  const btn = document.querySelector(`.key[data-key="${key}"]`);
  if (!btn) return;
  btn.classList.add("pressed");
  setTimeout(() => btn.classList.remove("pressed"), 120);
  press(key);
});

// Clicking an item through the glass only gives a hint: you must use the keypad
document.querySelectorAll(".slot").forEach((slotEl) => {
  slotEl.addEventListener("click", () => {
    if (!busy) setDisplay(`USE KEYPAD: ${slotEl.dataset.code}`, "hint");
  });
});