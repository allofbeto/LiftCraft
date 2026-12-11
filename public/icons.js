// TorchRep's own icons (public/icons/*.webp) in place of emoji.
//   ico("fire")        an <img> sized to the text around it (1em); use it inside HTML strings
//   iconImgs.fire      the same picture as an Image, for drawing on a canvas (the share cards)
const ico = (name, label = "") =>
  `<img class="ico" src="/icons/${name}.webp" width="128" height="128" alt="${label}">`;

const iconImgs = {};
for (const name of ["fire", "stopwatch"]) {
  iconImgs[name] = new Image();
  iconImgs[name].src = `/icons/${name}.webp`;
}
