```yaml
context:
  person: "plot holder"
  people: "plot holders"
  writer: "a plot holder at Ashgrove Community Garden"
  decider: "the Board"
  org: "the Association"
  spelling: "Australian/British"
  decided: "yes"
intro: "The Association's Board has decided not to renew the Ashgrove Community Garden's licence, which ends on 31 May 2027, so that 12 new affordable homes can be built on the site."
facts:
  - claim: "The Board has decided not to renew the garden's licence when it ends on 31 May 2027."
    from: ["m1"]
  - claim: "The site has been identified for 12 new affordable homes, subject to planning approval."
    from: ["m2"]
  - claim: "Plot holders will be asked to remove their belongings from the site by 15 May 2027."
    from: ["m3"]
  - claim: "The Board will review its development programme at its meeting on 18 March 2027."
    from: ["m4"]
  - claim: "The garden has 41 plots and has been on the site since 2011."
    from: ["m6"]
  - claim: "About a third of plot holders, 14 of them, are tenants of the Association."
    from: ["m7"]
  - claim: "Nobody from the Association asked the garden before the Board made its decision."
    from: ["m8"]
question: "What does your plot mean to you?"
answers:
  - label: "Growing my own food"
    point: "I grow food on my plot that I would otherwise have to buy."
  - label: "Time outdoors"
    point: "My plot gets me outside and active."
  - label: "My garden neighbours"
    point: "I know the people I garden alongside, and I value that."
  - label: "A place to unwind"
    point: "The garden is where I go to switch off and feel calmer."
  - label: "Years of work"
    point: "I have put a lot of time and effort into looking after my plot."
fields:
  - label: "Which describes you?"
    kind: "choice"
    effect: "who"
    who: "describe"
    place: "main"
    options:
      - label: "Plot holder"
        phrase: "plot holder"
        about: "self"
      - label: "Plot holder and tenant"
        phrase: "plot holder and a tenant of the Association"
        about: "self"
  - label: "Any of these apply?"
    kind: "checks"
    effect: "paragraph"
    place: "more"
    options:
      - label: "I've gardened here for years"
        point: "I have gardened at Ashgrove for many years."
      - label: "I share my plot"
        point: "I share my plot with other people."
  - label: "Anything else to add?"
    kind: "text"
    effect: "sentence"
    place: "more"
    placeholder: "what you grow, e.g. tomatoes and beans"
    example: "On my plot I grow {value}."
every_letter:
  - label: "Nobody asked us"
    point: "Nobody from the Association asked the garden before the Board decided, and we would like to be heard before the 18 March meeting."
  - label: "Not homes versus garden"
    point: "I support more affordable homes, and I do not think this has to be homes versus the garden."
some_letters:
  - label: "Tenants among us"
    point: "About a third of the garden's 41 plot holders are tenants of the Association."
asks:
  - "Pause the decision and meet the garden before 18 March."
  - "Look at keeping part of the site as garden alongside the homes."
  - "If the garden must move, offer another site on the estate before 31 May."
visual_idea: "A grid of 41 plots with 14 highlighted as plots held by Association tenants."
```
