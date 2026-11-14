/* Ardu-Teks — data layar */
(function (AT) {
  'use strict';

  AT.DISPLAYS = [
    {
      id: 'lcd1602', short: 'LCD 16x2', type: 'lcd', name: 'LCD 16x2 I2C', cols: 16, rows: 2,
      bus: 'i2c', addr: '0x27',
      desc: 'Karakter HD44780 + backpack PCF8574',
      libs: [{ name: 'LiquidCrystal_I2C', author: 'Frank de Brabander', header: 'LiquidCrystal_I2C.h' }]
    },
    {
      id: 'lcd2004', short: 'LCD 20x4', type: 'lcd', name: 'LCD 20x4 I2C', cols: 20, rows: 4,
      bus: 'i2c', addr: '0x27',
      desc: 'Karakter HD44780 + backpack PCF8574',
      libs: [{ name: 'LiquidCrystal_I2C', author: 'Frank de Brabander', header: 'LiquidCrystal_I2C.h' }]
    },
    {
      id: 'oled12864', short: 'OLED 128x64', type: 'oled', name: 'OLED SSD1306 128x64', w: 128, h: 64,
      bus: 'i2c', addr: '0x3C',
      desc: 'Monokrom 0.96", I2C',
      libs: [
        { name: 'Adafruit SSD1306', author: 'Adafruit', header: 'Adafruit_SSD1306.h' },
        { name: 'Adafruit GFX Library', author: 'Adafruit', header: 'Adafruit_GFX.h' }
      ]
    },
    {
      id: 'oled12832', short: 'OLED 128x32', type: 'oled', name: 'OLED SSD1306 128x32', w: 128, h: 32,
      bus: 'i2c', addr: '0x3C',
      desc: 'Monokrom 0.91", I2C',
      libs: [
        { name: 'Adafruit SSD1306', author: 'Adafruit', header: 'Adafruit_SSD1306.h' },
        { name: 'Adafruit GFX Library', author: 'Adafruit', header: 'Adafruit_GFX.h' }
      ]
    },
    {
      id: 'max7219', short: 'MAX7219', type: 'max', name: 'LED Matrix MAX7219 FC-16', modules: 4,
      bus: 'spi',
      desc: 'Modul 8x8 berantai, SPI',
      libs: [
        { name: 'MD_Parola', author: 'majicDesigns', header: 'MD_Parola.h' },
        { name: 'MD_MAX72XX', author: 'majicDesigns', header: 'MD_MAX72xx.h' }
      ]
    }
  ];

  AT.MAX_MODULE_OPTIONS = [1, 2, 4, 8];

  AT.getDisplay = function (id) {
    return AT.DISPLAYS.find(function (d) { return d.id === id; }) || null;
  };

  /**
   * Bangun daftar kabel (wiring) untuk kombinasi board + layar.
   * @returns {Array<{from:string,to:string,note?:string}>}
   */
  AT.buildWiring = function (board, display, opts) {
    if (!board || !display) return [];
    opts = opts || {};
    var rows = [];
    if (display.bus === 'i2c') {
      rows.push({ from: 'VCC', to: board.power, note: display.type === 'lcd' ? 'LCD butuh 5V agar kontras normal' : 'OLED bisa 3.3V atau 5V' });
      rows.push({ from: 'GND', to: 'GND' });
      rows.push({ from: 'SDA', to: board.i2c.sda });
      rows.push({ from: 'SCL', to: board.i2c.scl });
    } else {
      rows.push({ from: 'VCC', to: board.power, note: 'Matrix butuh 5V; jangan dari pin 3.3V' });
      rows.push({ from: 'GND', to: 'GND' });
      rows.push({ from: 'DIN', to: board.spi.mosi + ' (MOSI)' });
      rows.push({ from: 'CS', to: String(opts.csPin || board.spi.cs) });
      rows.push({ from: 'CLK', to: board.spi.sck + ' (SCK)' });
    }
    rows.push({ from: 'Tombol SYNC', to: String(opts.syncPin || board.sync) + ' ↔ GND', note: 'INPUT_PULLUP, tanpa resistor' });
    return rows;
  };
})(window.ArduTeks = window.ArduTeks || {});
