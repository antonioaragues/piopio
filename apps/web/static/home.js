// Picking a request shows its message and the capture of its result.
const buttons = [...document.querySelectorAll(".choices button")];
const chick = document.querySelector(".chick");

function pick(name) {
	load(name);
	for (const button of buttons) button.setAttribute("aria-pressed", String(button.value === name));
	for (const part of document.querySelectorAll("[data-ask]")) part.hidden = part.dataset.ask !== name;
	chick.classList.remove("hop");
	void chick.offsetWidth; // restarts the animation
	chick.classList.add("hop");
}

// Captures load when they're needed: on hover or focus if there is one, so choosing doesn't show an empty window.
function load(name) {
	document.querySelector(`.shot[data-ask="${name}"] img`).loading = "eager";
}

for (const button of buttons) {
	button.addEventListener("click", () => pick(button.value));
	button.addEventListener("pointerenter", () => load(button.value));
	button.addEventListener("focus", () => load(button.value));
}
document.querySelector(".choices").hidden = false;
