# Screen Buddy

## Who it helps

A student is stuck on a line of code, a diagram, or a step in a worked problem.
They need to see which part matters and why. The first visit should let them try a
lesson without sharing a screen or entering a key. This is our starting assumption
for the landing page.

## What it does

Screen Buddy takes a still image and a question. It draws the explanation over the
image and offers text, speech, and a model the student can turn. On Windows it can
put the same marks over the original app. The student can dismiss the marks and
keep working.

## Constraints

The Next.js web app runs on Vercel. The Windows app uses Tauri 2 and works on its
own, without the website. Both use the same study screen and annotation format. The project is independent and MIT licensed.
The examples need no account or API key. The app should explain when an image will
leave the device. A provider key is optional and belongs to the student or the host.

Keep annotations legible at different screen sizes. Give each pointer a text
equivalent. Support keyboard navigation, reduced motion, and a typed alternative
to voice. Do not require a microphone or screen sharing to complete a lesson.
