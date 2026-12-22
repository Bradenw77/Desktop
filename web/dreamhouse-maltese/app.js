const navToggle = document.querySelector(".nav-toggle");
const navMenu = document.querySelector("#nav-menu");
const filterButtons = document.querySelectorAll("[data-filter]");
const puppyCards = document.querySelectorAll(".puppy-card");
const inquireLinks = document.querySelectorAll(".inquire");
const puppyInterest = document.querySelector("#puppy-interest");
const form = document.querySelector("#apply-form");
const formError = document.querySelector("#form-error");
const confirmPanel = document.querySelector("#confirm");
const confirmCopy = document.querySelector("#confirm-copy");
const applyAside = document.querySelector("#apply-aside");
const resetForm = document.querySelector("#reset-form");
const galleryItems = [...document.querySelectorAll(".gallery-item")];
const lightbox = document.querySelector("#lightbox");
const lightboxImage = document.querySelector("#lightbox-image");
const lightboxCaption = document.querySelector("#lightbox-caption");

let galleryIndex = 0;

function closeMenu() {
  navMenu.classList.remove("is-open");
  navToggle.setAttribute("aria-expanded", "false");
}

navToggle.addEventListener("click", () => {
  const open = navMenu.classList.toggle("is-open");
  navToggle.setAttribute("aria-expanded", String(open));
});

navMenu.querySelectorAll("a").forEach((link) => {
  link.addEventListener("click", closeMenu);
});

filterButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const filter = button.dataset.filter;
    filterButtons.forEach((item) => {
      const active = item === button;
      item.classList.toggle("is-active", active);
      item.setAttribute("aria-selected", String(active));
    });
    puppyCards.forEach((card) => {
      const show = filter === "all" || card.dataset.status === filter;
      card.hidden = !show;
    });
  });
});

inquireLinks.forEach((link) => {
  link.addEventListener("click", () => {
    if (link.dataset.puppy) puppyInterest.value = link.dataset.puppy;
  });
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const data = new FormData(form);
  const required = ["name", "email", "phone", "puppy", "handoff"];
  const missing = required.some((key) => !String(data.get(key) || "").trim());
  formError.hidden = !missing;
  if (missing) return;

  confirmCopy.textContent = `${data.get("name")}, this prototype preview is for ${data.get("puppy")} with ${data.get("handoff")}. It does not send a message. Continue on Good Dog or Instagram to reach Dreamhouse Maltese.`;
  form.hidden = true;
  applyAside.hidden = true;
  confirmPanel.hidden = false;
  confirmPanel.scrollIntoView({ behavior: "smooth", block: "center" });
});

resetForm.addEventListener("click", () => {
  form.reset();
  form.hidden = false;
  applyAside.hidden = false;
  confirmPanel.hidden = true;
  formError.hidden = true;
});

function showGallery(index) {
  galleryIndex = (index + galleryItems.length) % galleryItems.length;
  const item = galleryItems.find((entry) => Number(entry.dataset.index) === galleryIndex) || galleryItems[galleryIndex];
  const image = item.querySelector("img");
  lightboxImage.src = image.getAttribute("src");
  lightboxImage.alt = image.alt;
  lightboxCaption.textContent = item.querySelector("span").textContent;
  lightbox.hidden = false;
  document.body.style.overflow = "hidden";
}

function closeGallery() {
  lightbox.hidden = true;
  document.body.style.overflow = "";
}

galleryItems.forEach((item) => {
  item.addEventListener("click", () => {
    const index = Number(item.dataset.index);
    showGallery(Number.isFinite(index) ? index : galleryItems.indexOf(item));
  });
});

lightbox.querySelector(".lightbox-close").addEventListener("click", closeGallery);
lightbox.querySelector(".prev").addEventListener("click", () => showGallery(galleryIndex - 1));
lightbox.querySelector(".next").addEventListener("click", () => showGallery(galleryIndex + 1));
lightbox.addEventListener("click", (event) => {
  if (event.target === lightbox) closeGallery();
});

document.addEventListener("keydown", (event) => {
  if (lightbox.hidden) return;
  if (event.key === "Escape") closeGallery();
  if (event.key === "ArrowLeft") showGallery(galleryIndex - 1);
  if (event.key === "ArrowRight") showGallery(galleryIndex + 1);
});
