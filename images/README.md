`icon.svg` is the only source. The other files are generated from it:

    convert -background none -density 300 icon.svg -resize 512x512 icon-512.png
    convert -background none -density 300 icon.svg -resize 180x180 apple-touch-icon.png
    convert -background none -density 300 icon.svg -define icon:auto-resize=48,32,16 favicon.ico
