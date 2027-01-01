"use strict";
(function () {
  const select = document.getElementById("link"), box = document.getElementById("qr");
  if (!select || !box) return;
  function draw() {
    const code = qrcode(0, "M");
    code.addData(select.value);
    code.make();
    box.innerHTML = code.createSvgTag({ cellSize: 6, margin: 24, scalable: true });
  }
  select.addEventListener("change", draw);
  document.getElementById("print").addEventListener("click", function () { window.print(); });
  draw();
})();
