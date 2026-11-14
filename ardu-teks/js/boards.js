/* Ardu-Teks — data board mikrokontroler */
(function (AT) {
  'use strict';

  /*
   * i2c   : pin SDA/SCL bawaan (Wire default core)
   * spi   : pin hardware SPI (untuk MAX7219) + CS default
   * sync  : pin tombol SYNC default (INPUT_PULLUP, tombol ke GND)
   * power : pin catu untuk modul 5V
   * fqbn  : Fully Qualified Board Name untuk arduino-cli
   */
  AT.BOARDS = [
    {
      id: 'uno', name: 'Arduino Uno', chip: 'ATmega328P', family: 'avr',
      i2c: { sda: 'A4', scl: 'A5' },
      spi: { mosi: '11', sck: '13', cs: '10' },
      sync: '2', baud: 9600, power: '5V', logic: '5V',
      flash: '32 KB', ram: '2 KB', fqbn: 'arduino:avr:uno',
      core: 'Arduino AVR Boards'
    },
    {
      id: 'nano', name: 'Arduino Nano', chip: 'ATmega328P', family: 'avr',
      i2c: { sda: 'A4', scl: 'A5' },
      spi: { mosi: 'D11', sck: 'D13', cs: '10' },
      sync: '2', baud: 9600, power: '5V', logic: '5V',
      flash: '32 KB', ram: '2 KB', fqbn: 'arduino:avr:nano',
      core: 'Arduino AVR Boards'
    },
    {
      id: 'mega', name: 'Arduino Mega 2560', chip: 'ATmega2560', family: 'avr',
      i2c: { sda: '20 (SDA)', scl: '21 (SCL)' },
      spi: { mosi: '51', sck: '52', cs: '10' },
      sync: '2', baud: 9600, power: '5V', logic: '5V',
      flash: '256 KB', ram: '8 KB', fqbn: 'arduino:avr:mega',
      core: 'Arduino AVR Boards'
    },
    {
      id: 'esp32', name: 'ESP32 DevKit', chip: 'ESP32-WROOM-32', family: 'esp32',
      i2c: { sda: 'GPIO21', scl: 'GPIO22' },
      spi: { mosi: 'GPIO23', sck: 'GPIO18', cs: '5' },
      sync: '4', baud: 115200, power: 'VIN (5V)', logic: '3.3V',
      flash: '4 MB', ram: '520 KB', fqbn: 'esp32:esp32:esp32',
      core: 'esp32 by Espressif Systems'
    },
    {
      id: 'esp8266', name: 'ESP8266 NodeMCU', chip: 'ESP8266 (ESP-12E)', family: 'esp8266',
      i2c: { sda: 'D2 (GPIO4)', scl: 'D1 (GPIO5)' },
      spi: { mosi: 'D7 (GPIO13)', sck: 'D5 (GPIO14)', cs: 'D8' },
      sync: 'D3', baud: 115200, power: 'VIN (5V)', logic: '3.3V',
      flash: '4 MB', ram: '80 KB', fqbn: 'esp8266:esp8266:nodemcuv2',
      core: 'esp8266 by ESP8266 Community',
      note: 'D3 (GPIO0) adalah pin boot: jangan tekan tombol SYNC saat board menyala.'
    },
    {
      id: 'bluepill', name: 'STM32 Blue Pill', chip: 'STM32F103C8T6', family: 'stm32',
      i2c: { sda: 'PB7', scl: 'PB6' },
      spi: { mosi: 'PA7', sck: 'PA5', cs: 'PA4' },
      sync: 'PA0', baud: 115200, power: '5V', logic: '3.3V',
      flash: '64 KB', ram: '20 KB', fqbn: 'STMicroelectronics:stm32:GenF1:pnum=BLUEPILL_F103C8',
      core: 'STM32 MCU based boards (STMicroelectronics)'
    },
    {
      id: 'blackpill', name: 'STM32 Black Pill', chip: 'STM32F411CEU6', family: 'stm32',
      i2c: { sda: 'PB7', scl: 'PB6' },
      spi: { mosi: 'PA7', sck: 'PA5', cs: 'PA4' },
      sync: 'PA0', baud: 115200, power: '5V', logic: '3.3V',
      flash: '512 KB', ram: '128 KB', fqbn: 'STMicroelectronics:stm32:GenF4:pnum=BLACKPILL_F411CE',
      core: 'STM32 MCU based boards (STMicroelectronics)',
      note: 'PA0 terhubung ke tombol KEY bawaan Black Pill — bisa langsung dipakai sebagai tombol SYNC.'
    },
    {
      id: 'nucleo', name: 'STM32 Nucleo-F401RE', chip: 'STM32F401RET6', family: 'stm32',
      i2c: { sda: 'D14 (PB9)', scl: 'D15 (PB8)' },
      spi: { mosi: 'D11 (PA7)', sck: 'D13 (PA5)', cs: 'D10' },
      sync: 'D2', baud: 115200, power: '5V', logic: '3.3V',
      flash: '512 KB', ram: '96 KB', fqbn: 'STMicroelectronics:stm32:Nucleo_64:pnum=NUCLEO_F401RE',
      core: 'STM32 MCU based boards (STMicroelectronics)'
    }
  ];

  AT.getBoard = function (id) {
    return AT.BOARDS.find(function (b) { return b.id === id; }) || null;
  };
})(window.ArduTeks = window.ArduTeks || {});
