import "@testing-library/jest-dom/vitest";

if (typeof HTMLElement !== "undefined") {
  HTMLElement.prototype.setCssProps = function (styles) {
    for (const [name, value] of Object.entries(styles)) this.style.setProperty(name, value);
  };
}
