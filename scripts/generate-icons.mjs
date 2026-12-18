import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const OUT_DIR = resolve(process.cwd(), 'public/icon');
mkdirSync(OUT_DIR, { recursive: true });

/**
 * Generates optically size-tuned Option F ("Fanned Gloss Deck") SVG markup.
 * Smaller toolbar icons (16px / 32px) slightly thicken vector strokes and drop
 * hairline borders so the emblem stays razor-sharp at native 1× pixel density.
 */
function buildIconSvg(size) {
  const isTiny = size <= 16;
  const isSmall = size <= 32;
  const wenStroke = isTiny ? 7.0 : isSmall ? 5.9 : 5.2;
  const aStroke = isSmall ? 6.8 : 6.2;
  const backOpacity = isTiny ? 0.52 : 0.46;
  const inset = isTiny ? 0 : 2;
  const boxSize = 128 - inset * 2;
  const rx = isTiny ? 30 : 28;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 128 128">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#1ea0ff"/>
      <stop offset="56%" stop-color="#0074cf"/>
      <stop offset="100%" stop-color="#004d94"/>
    </linearGradient>
  </defs>
  <rect x="${inset}" y="${inset}" width="${boxSize}" height="${boxSize}" rx="${rx}" fill="url(#bg)"/>
  ${isTiny ? '' : `<rect x="${inset + 1}" y="${inset + 1}" width="${boxSize - 2}" height="${boxSize - 2}" rx="${rx - 1}" fill="none" stroke="rgba(255,255,255,0.24)" stroke-width="2"/>`}
  <g transform="translate(77, 56) rotate(14)">
    <rect x="-27" y="-35" width="54" height="70" rx="15" fill="rgba(255,255,255,${backOpacity})"${isTiny ? '' : ' stroke="rgba(255,255,255,0.42)" stroke-width="1.5"'}/>
    ${
      isTiny
        ? ''
        : `<g transform="translate(10, -11) scale(0.74)" fill="none" stroke="#ffffff" stroke-width="${aStroke}" stroke-linecap="round" stroke-linejoin="round">
      <path d="M-11 14 L0 -14 L11 14"/>
      <path d="M-6.8 5 L6.8 5"/>
    </g>`
    }
  </g>
  ${
    isTiny
      ? ''
      : `<g transform="translate(52, 71) rotate(-6)">
    <rect x="-29" y="-36" width="58" height="72" rx="16" fill="rgba(0,38,84,0.24)"/>
  </g>`
  }
  <g transform="translate(50, 68) rotate(-6)">
    <rect x="-29" y="-36" width="58" height="72" rx="16" fill="#ffffff"/>
    <g transform="translate(0, ${isTiny ? -4 : -8}) scale(${isTiny ? 1.12 : 1.06})" fill="none" stroke="#0078d4" stroke-width="${wenStroke}" stroke-linecap="round" stroke-linejoin="round">
      <path d="M0 -14 L0 -7"/>
      <path d="M-13.5 -6.5 L13.5 -6.5"/>
      <path d="M7 -5.5 C5 4.5, -2.5 11.5, -12.5 15"/>
      <path d="M-7 -2.5 C-3 5.5, 3.5 11.5, 12.5 15"/>
    </g>
    ${isTiny ? '' : '<rect x="-15" y="18" width="30" height="6" rx="3" fill="#6cc0ff"/>'}
  </g>
</svg>`;
}

const PY_RASTERIZE = `
import ctypes, sys

class RsvgRectangle(ctypes.Structure):
    _fields_ = [("x", ctypes.c_double), ("y", ctypes.c_double), ("width", ctypes.c_double), ("height", ctypes.c_double)]

cairo = ctypes.CDLL("libcairo.so.2")
rsvg = ctypes.CDLL("librsvg-2.so.2")
gobj = ctypes.CDLL("libgobject-2.0.so.0")

cairo.cairo_image_surface_create.argtypes = [ctypes.c_int, ctypes.c_int, ctypes.c_int]
cairo.cairo_image_surface_create.restype = ctypes.c_void_p
cairo.cairo_create.argtypes = [ctypes.c_void_p]
cairo.cairo_create.restype = ctypes.c_void_p
cairo.cairo_surface_write_to_png.argtypes = [ctypes.c_void_p, ctypes.c_char_p]
cairo.cairo_surface_write_to_png.restype = ctypes.c_int
cairo.cairo_destroy.argtypes = [ctypes.c_void_p]
cairo.cairo_surface_destroy.argtypes = [ctypes.c_void_p]
gobj.g_object_unref.argtypes = [ctypes.c_void_p]

rsvg.rsvg_handle_new_from_data.argtypes = [ctypes.c_char_p, ctypes.c_size_t, ctypes.POINTER(ctypes.c_void_p)]
rsvg.rsvg_handle_new_from_data.restype = ctypes.c_void_p
rsvg.rsvg_handle_render_document.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(RsvgRectangle), ctypes.POINTER(ctypes.c_void_p)]
rsvg.rsvg_handle_render_document.restype = ctypes.c_int

svg_path, png_path, size_str = sys.argv[1], sys.argv[2], sys.argv[3]
size = int(size_str)
with open(svg_path, "rb") as f:
    data = f.read()

err = ctypes.c_void_p()
handle = rsvg.rsvg_handle_new_from_data(data, len(data), ctypes.byref(err))
if not handle:
    raise RuntimeError("librsvg failed to parse SVG")

surface = cairo.cairo_image_surface_create(0, size, size)
cr = cairo.cairo_create(surface)
rect = RsvgRectangle(0.0, 0.0, float(size), float(size))
ok = rsvg.rsvg_handle_render_document(handle, cr, ctypes.byref(rect), ctypes.byref(err))
if not ok:
    raise RuntimeError("librsvg failed to render SVG")

status = cairo.cairo_surface_write_to_png(surface, png_path.encode("utf-8"))
if status != 0:
    raise RuntimeError(f"cairo_surface_write_to_png failed with status {status}")

cairo.cairo_destroy(cr)
cairo.cairo_surface_destroy(surface)
gobj.g_object_unref(handle)
`;

const SIZES = [16, 32, 48, 128];

for (const size of SIZES) {
  const tmpSvg = join(tmpdir(), `glossa-icon-${size}-${process.pid}.svg`);
  const outPath = resolve(OUT_DIR, `${size}.png`);
  try {
    writeFileSync(tmpSvg, buildIconSvg(size), 'utf8');
    execFileSync('python3', ['-c', PY_RASTERIZE, tmpSvg, outPath, String(size)], {
      stdio: 'inherit',
    });
    if (!existsSync(outPath)) {
      throw new Error(`Expected output file missing: ${outPath}`);
    }
    console.log(`Generated ${outPath}`);
  } finally {
    rmSync(tmpSvg, { force: true });
  }
}

