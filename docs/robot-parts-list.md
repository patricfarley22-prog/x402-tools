# Starter robot parts list

Checked 2 January 2027. Nothing here was purchased. Prices change. Confirm the seller page before any purchase. Patric decides whether to buy.

This is a small wheeled robot a person can assemble. It is not a drone.

## Parts

| Part | Price seen | Link |
| --- | --- | --- |
| Raspberry Pi 5 4GB | $110.00 | [PiShop US](https://www.pishop.us/product/raspberry-pi-5-4gb/) |
| Raspberry Pi Camera Module 3 | $25 official starting price; $29.25 at PiShop | [Raspberry Pi Camera Module 3](https://www.raspberrypi.com/products/camera-module-3/), [PiShop cameras](https://www.pishop.us/product-category/raspberry-pi/raspberry-pi-cameras/camera-modules/) |
| Raspberry Pi 27W USB-C power supply | $11.99 | [Micro Center](https://www.microcenter.com/product/671927/raspberry-pi-27w-usb-c-psu-black) |
| L298N motor driver | $6.49 | [DIYmall L298N](https://www.amazon.com/Diymall-Module-Stepper-Modules-Arduino/dp/B00NJOTBOK) |
| 2WD chassis with motors, encoders, and battery holder | $15.99 | [DIYables 2WD chassis](https://www.amazon.com/Robot-Arduino-ESP32-ESP8266-Raspberry/dp/B0BPGNZ8FX) |
| Pi 5 camera cable | Not priced on this pass | Pi 5 needs the newer camera cable. The Camera Module 3 listing says the camera ships with a cable, but Pi 5 cable fit should be confirmed before purchase. |

Battery cells for the chassis holder were not priced on this pass. The chassis listing includes a battery holder, not a confirmed cell count.

## Total

Using the PiShop Pi 5 price, the official $25 camera starting price, the Micro Center power supply, the $6.49 driver, and the $15.99 chassis:

$110.00 + $25.00 + $11.99 + $6.49 + $15.99 = **$169.47**

If the camera is bought from PiShop at $29.25, the total is **$173.72**.

Not included: battery cells, a microSD card, jumper wires, shipping, and tax.

## Assembly notes

1. Do not power the motors from the Pi 5 GPIO pins. The L298N drives the motors from the battery pack.
2. Mount the Pi 5 on the chassis with standoffs so the board does not touch the motor wires.
3. Connect the Pi 5 camera with a cable that fits the Pi 5 connector.
4. Wire each chassis motor to one L298N output pair. Connect L298N logic pins to Pi GPIO, and share ground between the battery pack, the driver, and the Pi.
5. Power the Pi from the 27W USB-C supply while testing on a bench. Use the battery pack for the motors.
6. Install Raspberry Pi OS, enable the camera, and test one motor at a time with the wheels off the table.
7. Only then put the robot on the floor and try forward, back, and turn.

Stop if a wire is hot, a motor does not match the command, or the Pi browns out.
