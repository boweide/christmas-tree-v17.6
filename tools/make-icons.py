# 生成 PWA 图标：深色底 + 金色圣诞树 + 星星光晕，输出 512/192/180。
# python tools/make-icons.py
import math
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

S = 1024
OUT = Path(__file__).resolve().parent.parent / "icons"
OUT.mkdir(exist_ok=True)

random.seed(17)

# ---------- 底：近黑 + 中心暖光 ----------
img = Image.new("RGBA", (S, S), (5, 5, 5, 255))
glow = Image.new("L", (S, S), 0)
gd = ImageDraw.Draw(glow)
for r in range(int(S * 0.62), 0, -6):
    a = int(46 * (1 - r / (S * 0.62)) ** 2.2)
    gd.ellipse([S / 2 - r, S / 2 - r, S / 2 + r, S / 2 + r], fill=a)
img = Image.alpha_composite(img, Image.composite(
    Image.new("RGBA", (S, S), (255, 186, 92, 255)),
    Image.new("RGBA", (S, S), (0, 0, 0, 0)),
    glow,
))

# ---------- 树：三层三角 ----------
TIERS = [
    # (apex_y, base_y, half_width, 颜色)
    (300, 520, 96, (255, 236, 176)),
    (430, 660, 148, (243, 206, 122)),
    (560, 790, 204, (214, 165, 74)),
]
tree_mask = Image.new("L", (S, S), 0)
td = ImageDraw.Draw(tree_mask)
for apex, base, hw, _ in TIERS:
    td.polygon([(S / 2, apex), (S / 2 - hw, base), (S / 2 + hw, base)], fill=255)
td.rectangle([S / 2 - 34, 780, S / 2 + 34, 856], fill=255)

# 树体：用遮罩上色
tree_layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
tl = ImageDraw.Draw(tree_layer)
for apex, base, hw, color in TIERS:
    tl.polygon([(S / 2, apex), (S / 2 - hw, base), (S / 2 + hw, base)], fill=color + (255,))
tl.rectangle([S / 2 - 34, 780, S / 2 + 34, 856], fill=(150, 106, 46, 255))

# 外发光
halo = tree_mask.filter(ImageFilter.GaussianBlur(46))
img = Image.alpha_composite(img, Image.composite(
    Image.new("RGBA", (S, S), (255, 196, 96, 255)),
    Image.new("RGBA", (S, S), (0, 0, 0, 0)),
    halo.point(lambda v: int(v * 0.55)),
))
img = Image.alpha_composite(img, tree_layer)

# ---------- 星星 ----------
def star(draw, cx, cy, r_out, r_in, color, points=4):
    pts = []
    for i in range(points * 2):
        ang = -math.pi / 2 + i * math.pi / points
        r = r_out if i % 2 == 0 else r_in
        pts.append((cx + math.cos(ang) * r, cy + math.sin(ang) * r))
    draw.polygon(pts, fill=color)

star_glow = Image.new("L", (S, S), 0)
sd = ImageDraw.Draw(star_glow)
star(sd, S / 2, 244, 120, 34, 255)
img = Image.alpha_composite(img, Image.composite(
    Image.new("RGBA", (S, S), (255, 240, 190, 255)),
    Image.new("RGBA", (S, S), (0, 0, 0, 0)),
    star_glow.filter(ImageFilter.GaussianBlur(34)).point(lambda v: int(v * 0.9)),
))
star_layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
star(ImageDraw.Draw(star_layer), S / 2, 244, 96, 27, (255, 224, 138, 255))
img = Image.alpha_composite(img, star_layer)

# ---------- 挂饰 ----------
deco = Image.new("RGBA", (S, S), (0, 0, 0, 0))
dd = ImageDraw.Draw(deco)
for apex, base, hw, _ in TIERS:
    for _ in range(14):
        t = random.random() ** 0.7
        y = apex + (base - apex) * t
        x = S / 2 + (random.random() * 2 - 1) * hw * t * 0.92
        r = random.uniform(7, 13)
        col = random.choice([(226, 58, 58, 255), (255, 214, 120, 255), (255, 246, 220, 255)])
        dd.ellipse([x - r, y - r, x + r, y + r], fill=col)
img = Image.alpha_composite(img, deco)

# ---------- 导出 ----------
for size, name in [(512, "icon-512.png"), (192, "icon-192.png"), (180, "apple-touch-icon.png"), (1024, "icon-1024.png")]:
    img.resize((size, size), Image.LANCZOS).save(OUT / name, optimize=True)
    print("wrote", OUT / name)
