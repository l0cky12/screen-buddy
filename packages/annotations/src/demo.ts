import type { Annotation, Explanation, Model, ModelCard, Point } from "./index";

export const sampleIds = ["science", "math", "code", "workflow"] as const;
export type SampleId = (typeof sampleIds)[number];

interface Lesson {
  label: string;
  title: string;
  alt: string;
  question: string;
  topic: RegExp;
  explanation: Explanation;
  followUps: { question: string; pattern: RegExp; explanation: Explanation }[];
}

const point = (x: number, y: number): Point => ({ x: x / 720, y: y / 450 });
const pointer = (x: number, y: number): Annotation => ({ type: "pointer", ...point(x, y) });
const arrow = (x: number, y: number, endX: number, endY: number): Annotation => ({
  type: "arrow",
  from: point(x, y),
  to: point(endX, endY),
});
const circle = (x: number, y: number, rx: number, ry: number): Annotation => ({
  type: "circle",
  ...point(x, y),
  rx: rx / 720,
  ry: ry / 450,
});
const box = (x: number, y: number, w: number, h: number): Annotation => ({
  type: "box",
  ...point(x, y),
  width: w / 720,
  height: h / 450,
});
const card = (x: number, y: number, title: string, body: string): Annotation => ({
  type: "card",
  ...point(x, y),
  title,
  body,
});

const modelLibrary: Record<Model, [string, string, string]> = {
  earth: [
    "Inside Earth",
    "Turn the globe to see where the liquid outer core surrounds the solid inner core.",
    "The crust and mantle surround a liquid outer core and a solid inner core. This cutaway exaggerates the thin crust so you can see it.",
  ],
  cube: [
    "Cube",
    "Count six square faces, twelve edges and eight corners.",
    "A cube has equal length, width and height. Multiply the side length by itself three times to get its volume.",
  ],
  pyramid: [
    "Square pyramid",
    "Follow the four triangular faces up to one point.",
    "A square pyramid has a square base and four triangular sides. Its volume is one third of the base area times the perpendicular height.",
  ],
  atom: [
    "A model of an atom",
    "The rings are a drawing aid. Real electrons do not follow fixed paths.",
    "An atom has a small nucleus surrounded by electrons. The central cluster represents protons and neutrons. The rings help show the electrons, but real electrons occupy clouds of probability.",
  ],
  sphere: [
    "Sphere",
    "Every point on the surface is the same distance from the center.",
    "Slice a sphere through its center and you get a circle. A slice closer to a pole gives a smaller circle.",
  ],
  cylinder: [
    "Cylinder",
    "Both circular ends have the same radius.",
    "A cylinder stacks equal circles along its height. Multiply the area of one circular base by its height to find the volume.",
  ],
  cone: [
    "Cone",
    "Notice how the circular cross sections shrink toward the tip.",
    "A cone has one circular base and one tip. It holds one third the volume of a cylinder with the same base and height.",
  ],
};

export function demoModel(name: Model): ModelCard {
  const [title, caption] = modelLibrary[name];
  return { type: "model3d", model: name, title, caption };
}

const earth = demoModel("earth");
const roots = [circle(454, 332, 24, 24), circle(542, 332, 24, 24)];

export const lessons: Record<SampleId, Lesson> = {
  science: {
    label: "Science",
    title: "Earth’s layers",
    alt: "A cutaway of Earth. The crust covers the mantle. The orange outer core surrounds the yellow inner core.",
    question: "Why is the inner core solid?",
    topic: /inner|core|iron|pressur|melt|solid|earth|planet|center|centre/i,
    explanation: {
      answer:
        "It’s all about pressure. The weight of the layers above squeezes the iron so tightly that it stays solid, even at around 5,500°C.",
      annotations: [
        circle(282, 224, 52, 50),
        arrow(133, 119, 242, 188),
        card(100, 97, "Solid iron", "Extreme pressure keeps the hot iron from melting."),
        box(529, 316, 118, 42),
        pointer(625, 350),
        earth,
      ],
    },
    followUps: [
      {
        question: "Why is the outer core liquid?",
        pattern: /outer|magnet|^(?!.*inner).*liquid/i,
        explanation: {
          answer:
            "The outer core is under less pressure. Its iron can flow, and as Earth rotates, that moving metal generates our magnetic field.",
          annotations: [
            circle(351, 219, 36, 48),
            box(530, 222, 130, 42),
            pointer(337, 233),
            card(537, 377, "Liquid metal", "Moving iron carries electric currents."),
            earth,
          ],
        },
      },
      {
        question: "How do we know what’s inside?",
        pattern:
          /seismic|earthquake|waves?|how (do|can) (we|you|scientists) (know|tell|see)|evidence/i,
        explanation: {
          answer:
            "Earthquakes send seismic waves through Earth. Shear waves can’t travel through liquid, so the places they never reach reveal a liquid outer core.",
          annotations: [
            circle(351, 219, 36, 48),
            arrow(501, 181, 388, 210),
            card(
              547,
              155,
              "Waves stop here",
              "A liquid can’t carry the sideways motion of a shear wave.",
            ),
            earth,
          ],
        },
      },
      {
        question: "How does the mantle move?",
        pattern: /mantle|tectonic|plates?\b/i,
        explanation: {
          answer:
            "The mantle is mostly solid rock. Over millions of years, hot rock creeps upward and cooler rock sinks. That slow motion helps move the plates above.",
          annotations: [box(529, 136, 96, 41), pointer(399, 184), circle(392, 175, 36, 34), earth],
        },
      },
      {
        question: "How thick is the crust?",
        pattern: /crust|surface|\bthin(ner)?\b/i,
        explanation: {
          answer:
            "The crust is a thin layer of rock. It’s about 5 to 10 km thick under oceans and up to 70 km under continents. The diagram exaggerates its thickness.",
          annotations: [circle(391, 103, 25, 25), pointer(398, 119), box(530, 54, 76, 40), earth],
        },
      },
      {
        question: "How hot is the center?",
        pattern: /temperature|how hot|degrees/i,
        explanation: {
          answer:
            "Estimates put the center of Earth near 5,500°C. That’s close to the temperature at the Sun’s visible surface. Pressure keeps the inner core solid.",
          annotations: [circle(282, 224, 48, 48), pointer(301, 242), earth],
        },
      },
      {
        question: "Can I see all the layers?",
        pattern: /layer|label|structure|diagram|how many|cutaway|3d/i,
        explanation: {
          answer: modelLibrary.earth[2],
          annotations: [
            box(526, 48, 150, 318),
            arrow(499, 401, 557, 365),
            pointer(627, 344),
            earth,
          ],
        },
      },
    ],
  },
  math: {
    label: "Math",
    title: "Solving a quadratic",
    alt: "The graph of y equals x squared minus four x plus three crosses the horizontal axis at one and three.",
    question: "How do I find both roots?",
    topic: /quadratic|root|parabola|graph|equation|solv|cross|x.intercept|zero|plotted|dots/i,
    explanation: {
      answer:
        "Set y to zero. The quadratic factors into (x − 1)(x − 3). Either factor can equal zero, so the roots are x = 1 and x = 3. The dots show both crossings.",
      annotations: [
        ...roots,
        box(32, 169, 238, 58),
        arrow(360, 254, 435, 305),
        pointer(558, 350),
        card(332, 230, "Roots", "At both crossings the height is zero."),
      ],
    },
    followUps: [
      {
        question: "Where is the vertex?",
        pattern: /vertex|minimum|turning|symmetr|lowest/i,
        explanation: {
          answer:
            "The roots are 1 and 3. Their midpoint is x = 2. Substitute 2 into the equation to get 4 − 8 + 3 = −1, so the vertex is (2, −1).",
          annotations: [
            circle(498, 376, 24, 23),
            arrow(554, 235, 508, 349),
            card(559, 213, "Minimum", "The lowest point is halfway between the roots."),
            pointer(511, 392),
          ],
        },
      },
      {
        question: "How do I factor it?",
        pattern: /factor|split|multiply|simpl|expand/i,
        explanation: {
          answer:
            "Look for two numbers that multiply to 3 and add to −4. They’re −1 and −3. Expanding (x − 1)(x − 3) gives x² − 4x + 3 again.",
          annotations: [
            box(32, 169, 238, 58),
            arrow(244, 322, 200, 238),
            pointer(239, 207),
            ...roots,
          ],
        },
      },
      {
        question: "What is the y-intercept?",
        pattern: /intercept.*y\b|y.intercept|vertical axis/i,
        explanation: {
          answer:
            "Set x to zero for the y-intercept. Both terms containing x vanish, leaving y = 3. Look where the curve meets the vertical axis.",
          annotations: [circle(410, 200, 22, 22), pointer(416, 209), arrow(523, 164, 437, 189)],
        },
      },
    ],
  },
  code: {
    label: "Code",
    title: "Python list indexing",
    alt: "A Python loop uses range of len of topics plus one. Line four raises IndexError because the list index is out of range.",
    question: "Why does this loop crash?",
    topic: /loop|python|crash|fix|bug|code|items?|list|index|topics|print|output/i,
    explanation: {
      answer:
        "The list has three items, so its last index is 2. Adding 1 makes the loop try index 3. Remove the + 1 and the loop stops after the last item.",
      annotations: [
        box(417, 156, 56, 40),
        arrow(567, 122, 476, 163),
        card(550, 100, "One too many", "range(4) includes 3, but topics[3] doesn’t exist."),
        pointer(461, 187),
        box(28, 374, 425, 39),
      ],
    },
    followUps: [
      {
        question: "How would you rewrite it?",
        pattern: /rewrite|clean|direct|better|simpl|alternative/i,
        explanation: {
          answer:
            "Loop over the values directly. Write “for topic in topics:” and indent “print(topic)” below it. Python gives you one value at a time, so you don’t need an index.",
          annotations: [
            box(93, 156, 410, 77),
            pointer(245, 220),
            card(575, 142, "Loop over values", "Use the item itself instead of a position."),
          ],
        },
      },
      {
        question: "What does IndexError mean?",
        pattern: /indexerror|exception|traceback|line (4|four)|error message/i,
        explanation: {
          answer:
            "Python tried to read a position that doesn’t exist. Line 4 fails when i reaches 3. The extra step comes from + 1 on the line above.",
          annotations: [
            box(28, 374, 425, 39),
            box(93, 198, 260, 37),
            pointer(289, 224),
            card(534, 225, "Check the index", "The last item, biology, is at position 2."),
          ],
        },
      },
      {
        question: "Where does range stop?",
        pattern: /range|indexing|zero|start|length|\blen\b/i,
        explanation: {
          answer:
            "range stops just before its upper bound. For three items, range(3) gives 0, 1 and 2. With + 1, it produces an extra index of 3.",
          annotations: [box(206, 155, 274, 40), arrow(531, 279, 439, 199), pointer(439, 180)],
        },
      },
    ],
  },
  workflow: {
    label: "Apps",
    title: "Sharing biology notes",
    alt: "A sharing dialog shows Anyone with the link, a Viewer menu, and a Copy link button.",
    question: "How do I share a read-only link?",
    topic: /shar(e|ing)|read.only|view(ing|er)?|copy|link|notes|send/i,
    explanation: {
      answer:
        "Keep the permission set to Viewer, then choose Copy link. Anyone who gets this link can read the notes. For private work, share only with specific people.",
      annotations: [
        box(489, 261, 122, 58),
        box(105, 341, 129, 59),
        arrow(386, 365, 246, 368),
        pointer(211, 379),
        card(566, 215, "View only", "Readers can’t change the original document."),
      ],
    },
    followUps: [
      {
        question: "Who can see my notes?",
        pattern: /private|who (can|has)|access|restrict|safe|public|sign.in/i,
        explanation: {
          answer:
            "Right now, anyone with the link can open the notes without signing in. Change General access to Restricted and invite the people you choose before sharing private work.",
          annotations: [
            box(107, 230, 338, 92),
            pointer(240, 299),
            card(491, 205, "Check access", "Viewer prevents edits, but the link is still public."),
          ],
        },
      },
      {
        question: "How do I stop sharing?",
        pattern: /stop|revoke|turn off|disable|unshare|remove/i,
        explanation: {
          answer:
            "Change Anyone with the link to Restricted. Then check the list of people you invited. They may still have access through their own accounts.",
          annotations: [
            box(107, 230, 338, 92),
            pointer(260, 278),
            card(527, 210, "Two ways in", "Check both link access and individual invitations."),
          ],
        },
      },
      {
        question: "Can viewers edit the file?",
        pattern: /edit|write|permission|role/i,
        explanation: {
          answer:
            "The Viewer menu controls what people can do. An Editor can change the original, so limit access to people you trust before giving them that role.",
          annotations: [box(489, 261, 122, 58), pointer(583, 290)],
        },
      },
    ],
  },
};

function matchTopic(lesson: Lesson, question: string) {
  return lesson.followUps.findIndex(({ pattern }) => pattern.test(question));
}

export function nextDemoQuestion(sample: SampleId, question: string): string {
  const lesson = lessons[sample];
  const index = matchTopic(lesson, question);
  return lesson.followUps[index + 1]?.question ?? lesson.question;
}

const generalQuestion =
  /^(please |can you |could you )?(help|what is this|show me|explain)( me| this| it| please)?[.!?]*$/i;

export function explainDemo(question: string, sample?: SampleId, focus?: Point): Explanation {
  const concept = question
    .toLowerCase()
    .match(/\b(cube|pyramid|sphere|atom|cylinder|cone)s?\b/)?.[1] as Model | undefined;
  if (concept) return { answer: modelLibrary[concept][2], annotations: [demoModel(concept)] };
  if (sample) {
    const lesson = lessons[sample];
    const followUp = lesson.followUps[matchTopic(lesson, question)];
    if (followUp) return followUp.explanation;
    if (lesson.topic.test(question) || generalQuestion.test(question)) return lesson.explanation;
    if (!/\bearth\b/i.test(question)) {
      return {
        answer: `Demo mode has a few built-in answers for “${lesson.title}”. Try the suggested question below or choose an AI provider in settings for other questions.`,
        annotations: [],
      };
    }
  }
  if (/\b(earth|crust|mantle|core)\b/i.test(question)) {
    return { answer: modelLibrary.earth[2], annotations: [earth] };
  }
  const target = focus ?? { x: 0.5, y: 0.5 };
  const x = Math.max(0.125, Math.min(0.875, target.x));
  const y = Math.max(0.125, Math.min(0.875, target.y));
  return {
    answer: /^mark (this spot|the center)$/i.test(question)
      ? "Look inside the box. What do you recognize? Try explaining it in your own words."
      : "Demo mode can mark a spot, but it can’t read your screenshot. Choose an AI provider in settings to explain the image.",
    annotations: [
      { type: "box", x: x - 0.125, y: y - 0.125, width: 0.25, height: 0.25 },
      { type: "pointer", ...target },
      {
        type: "card",
        x,
        y: y < 0.5 ? y + 0.22 : y - 0.22,
        title: "Start here",
        body: "Tap a different part of the screenshot to move this mark.",
      },
    ],
  };
}
