// Picking a request shows its message and a drawing of its result.
const buttons = [...document.querySelectorAll(".choices button")];
const chick = document.querySelector(".chick");

function pick(name) {
	for (const button of buttons) button.setAttribute("aria-pressed", String(button.value === name));
	for (const part of document.querySelectorAll("[data-ask]")) part.hidden = part.dataset.ask !== name;
	chick.classList.remove("hop");
	void chick.offsetWidth; // restarts the animation
	chick.classList.add("hop");
}

for (const button of buttons) button.addEventListener("click", () => pick(button.value));
document.querySelector(".choices").hidden = false;
