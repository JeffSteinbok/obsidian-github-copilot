import { addIcon } from "obsidian";
import { PROVIDER_ICONS } from "./providerIcons";

export const COPILOT_ICON = "gcv-copilot";
export const COPILOT_COLOR_ICON = "gcv-copilot-color";
export const GITHUB_ICON = "gcv-github";

/*! Primer Octicons: https://github.com/primer/octicons
 * MIT License
 * Copyright (c) 2026 GitHub Inc.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
// GitHub mark scaled from 16px to Obsidian's 100px icon grid.
const GITHUB_SVG =
  '<g fill="currentColor" transform="scale(6.25)">' +
  '<path d="M6.766 11.328c-2.063-.25-3.516-1.734-3.516-3.656 0-.781.281-1.625.75-2.188-.203-.515-.172-1.609.063-2.062.625-.078 1.468.25 1.968.703.594-.187 1.219-.281 1.985-.281.765 0 1.39.094 1.953.265.484-.437 1.344-.765 1.969-.687.218.422.25 1.515.046 2.047.5.593.766 1.39.766 2.203 0 1.922-1.453 3.375-3.547 3.64.531.344.89 1.094.89 1.954v1.625c0 .468.391.734.86.547C13.781 14.359 16 11.53 16 8.03 16 3.61 12.406 0 7.984 0 3.563 0 0 3.61 0 8.031a7.88 7.88 0 0 0 5.172 7.422c.422.156.828-.125.828-.547v-1.25c-.219.094-.5.156-.75.156-1.031 0-1.64-.562-2.078-1.609-.172-.422-.36-.672-.719-.719-.187-.015-.25-.093-.25-.187 0-.188.313-.328.625-.328.453 0 .844.281 1.25.86.313.452.64.655 1.031.655s.641-.14 1-.5c.266-.265.47-.5.657-.656"/>' +
  "</g>";

// GitHub Copilot mark from Primer Octicons (MIT), scaled from 24px to Obsidian's 100px icon grid.
const COPILOT_SVG =
  '<g fill="currentColor" transform="scale(4.1667)">' +
  '<path d="M23.922 16.992c-.861 1.495-5.859 5.023-11.922 5.023-6.063 0-11.061-3.528-11.922-5.023A.641.641 0 0 1 0 16.736v-2.869a.841.841 0 0 1 .053-.22c.372-.935 1.347-2.292 2.605-2.656.167-.429.414-1.055.644-1.517a10.195 10.195 0 0 1-.052-1.086c0-1.331.282-2.499 1.132-3.368.397-.406.89-.717 1.474-.952 1.399-1.136 3.392-2.093 6.122-2.093 2.731 0 4.767.957 6.166 2.093.584.235 1.077.546 1.474.952.85.869 1.132 2.037 1.132 3.368 0 .368-.014.733-.052 1.086.23.462.477 1.088.644 1.517 1.258.364 2.233 1.721 2.605 2.656a.832.832 0 0 1 .053.22v2.869a.641.641 0 0 1-.078.256ZM12.172 11h-.344a4.323 4.323 0 0 1-.355.508C10.703 12.455 9.555 13 7.965 13c-1.725 0-2.989-.359-3.782-1.259a2.005 2.005 0 0 1-.085-.104L4 11.741v6.585c1.435.779 4.514 2.179 8 2.179 3.486 0 6.565-1.4 8-2.179v-6.585l-.098-.104s-.033.045-.085.104c-.793.9-2.057 1.259-3.782 1.259-1.59 0-2.738-.545-3.508-1.492a4.323 4.323 0 0 1-.355-.508h-.016.016Zm.641-2.935c.136 1.057.403 1.913.878 2.497.442.544 1.134.938 2.344.938 1.573 0 2.292-.337 2.657-.751.384-.435.558-1.15.558-2.361 0-1.14-.243-1.847-.705-2.319-.477-.488-1.319-.862-2.824-1.025-1.487-.161-2.192.138-2.533.529-.269.307-.437.808-.438 1.578v.021c0 .265.021.562.063.893Zm-1.626 0c.042-.331.063-.628.063-.894v-.02c-.001-.77-.169-1.271-.438-1.578-.341-.391-1.046-.69-2.533-.529-1.505.163-2.347.537-2.824 1.025-.462.472-.705 1.179-.705 2.319 0 1.211.175 1.926.558 2.361.365.414 1.084.751 2.657.751 1.21 0 1.902-.394 2.344-.938.475-.584.742-1.44.878-2.497Z"/>' +
  '<path d="M14.5 14.25a1 1 0 0 1 1 1v2a1 1 0 0 1-2 0v-2a1 1 0 0 1 1-1Zm-5 0a1 1 0 0 1 1 1v2a1 1 0 0 1-2 0v-2a1 1 0 0 1 1-1Z"/>' +
  "</g>";

export function registerIcons(): void {
  addIcon(GITHUB_ICON, GITHUB_SVG);
  addIcon(COPILOT_ICON, COPILOT_SVG);
  addIcon(COPILOT_COLOR_ICON,
    '<defs><linearGradient id="gcv-copilot-gradient" x1="0" y1="0" x2="1" y2="1">' +
    '<stop stop-color="#36b8f4"/><stop offset=".5" stop-color="#7554e8"/><stop offset="1" stop-color="#e657a6"/>' +
    "</linearGradient></defs>" + COPILOT_SVG.replace('fill="currentColor"', 'fill="url(#gcv-copilot-gradient)"'));
  for (const [provider, svg] of Object.entries(PROVIDER_ICONS)) {
    const colored = provider === "gemini"
      ? '<defs><linearGradient id="gcv-gemini-gradient" x1="0" y1="0" x2="1" y2="1">' +
        '<stop stop-color="#f94543"/><stop offset=".3" stop-color="#fabc12"/>' +
        '<stop offset=".6" stop-color="#08b962"/><stop offset="1" stop-color="#3186ff"/>' +
        "</linearGradient></defs>" + svg.replace('fill="currentColor"', 'fill="url(#gcv-gemini-gradient)"')
      : provider === "mistral"
        ? '<defs><linearGradient id="gcv-mistral-gradient" x1="0" y1="0" x2="0" y2="1">' +
          '<stop stop-color="#ffd700"/><stop offset=".25" stop-color="#ffaf00"/>' +
          '<stop offset=".5" stop-color="#ff8205"/><stop offset=".75" stop-color="#fa500f"/>' +
          '<stop offset="1" stop-color="#e10500"/></linearGradient></defs>' +
          svg.replace('fill="currentColor"', 'fill="url(#gcv-mistral-gradient)"')
      : svg;
    addIcon(`gcv-provider-${provider}`, colored);
  }
}
