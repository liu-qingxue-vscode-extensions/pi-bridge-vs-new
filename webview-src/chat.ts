
const countElement = document.getElementById("count");
const button = document.getElementById("increment");

let count = 0;

button?.addEventListener("click", () => {
    count++;

    if (countElement) {
        countElement.textContent = String(count);
    }
});
