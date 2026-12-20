import { describe, expect, it } from "vitest";
import type { KitchenOrder, ReceiptDto } from "@/features/orders/api";
import {
  DEFAULT_PRINT_SETTINGS,
  type KitchenPrintDocument,
  type ReceiptPrintDocument,
} from "./api";
import {
  kitchenTicketFromDocument,
  kitchenTicketFromQueue,
  kitchenTicketFromReceipt,
  kitchenTicketHtml,
} from "./kitchenTicketHtml";
import {
  buildPrintDocument,
  escapeHtml,
  pageRule,
  printNumber,
  printableWidthMm,
  pxToMm,
} from "./printDocument";
import { receiptHtml, receiptPrintData, receiptPrintDataFromDocument } from "./receiptHtml";
import { testKitchenData, testReceiptData } from "./testPrint";

/** Printer MVP template contract (audit §6/§10): snapshot contents,
 *  omission rules, widths, escaping, labels, totals. */

function receiptFixture(over: Partial<ReceiptDto> = {}): ReceiptDto {
  return {
    orderId: "o1",
    orderNumber: "DK-main-20261220-0042",
    branchId: "b1",
    branchName: "Main Branch",
    storeSlug: "khan-foods",
    storeName: "Khan Foods",
    storeLogoUrl: "/media/files/logo.png",
    storePhone: "0300 1111111",
    branchPhone: "0300 2222222",
    branchAddress: "Main Road, Mirpur",
    branchTimezone: "Asia/Karachi",
    tableName: null,
    sectionName: null,
    deliveryInstructions: "Ring the bell twice",
    channel: 1,
    orderType: 2, // Delivery
    status: 3,
    paymentStatus: 0, // Unpaid
    fulfillmentStatus: 2,
    customerName: "Ayesha Khan",
    customerPhone: "0321 5551234",
    deliveryAddress: "House 4, Street 2",
    notes: "Less spicy please",
    items: [
      {
        id: "i1",
        menuItemId: "m1",
        productName: "Zinger Burger",
        variantName: "Large",
        quantity: 2,
        unitPrice: 550,
        lineTotal: 1100,
        notes: "No onion",
        prepNotes: "SECRET PREP NOTE",
        modifiers: [{ modifierId: "x1", modifierName: "Extra cheese", priceDelta: 80 }],
      },
      {
        id: "i2",
        menuItemId: "m2",
        productName: "Family Deal",
        quantity: 3,
        unitPrice: 999,
        lineTotal: 2997,
        notes: null,
        prepNotes: null,
        modifiers: [],
        isDeal: true,
        dealComponents: [
          { componentName: "Burger", quantity: 2 },
          { componentName: "Drink", quantity: 2 },
        ],
      },
    ],
    subtotal: 4097,
    discountType: 1,
    discountValue: 10,
    discountAmount: 410,
    discountReason: "SECRET DISCOUNT REASON",
    taxRatePercent: 5,
    taxAmount: 184,
    serviceChargeRatePercent: 0,
    serviceChargeAmount: 0,
    deliveryCharge: 150,
    total: 4021,
    currency: "PKR",
    amountPaid: 0,
    amountRefunded: 0,
    outstandingAmount: 4021,
    createdAtUtc: "2026-12-20T10:30:00Z",
    payments: [],
    paymentIntent: 1, // CashOnDelivery
    ...over,
  };
}

describe("receipt template", () => {
  it("prints snapshot identity, items, deal contents, totals and payment", () => {
    const html = receiptHtml(receiptPrintData(receiptFixture(), DEFAULT_PRINT_SETTINGS));
    expect(html).toContain("Khan Foods");
    expect(html).toContain("Main Branch");
    expect(html).toContain("Main Road, Mirpur");
    expect(html).toContain("0300 2222222"); // branch phone wins over store phone
    expect(html).toContain("DK-main-20261220-0042");
    expect(html).toContain("Delivery");
    expect(html).toContain("Ayesha Khan");
    expect(html).toContain("0321 5551234");
    expect(html).toContain("Deliver to: House 4, Street 2");
    expect(html).toContain("Delivery instructions: Ring the bell twice");
    expect(html).toContain("2 × Zinger Burger (Large)");
    expect(html).toContain("Extra cheese");
    expect(html).toContain("In this deal (each): Burger ×2 · Drink ×2");
    expect(html).toContain("Note: No onion");
    expect(html).toContain("TOTAL");
    expect(html).toMatch(/4,021/);
    expect(html).toContain("Still to pay");
    expect(html).toContain("Cash on delivery");
    expect(html).toContain("Thank you!");
    expect(html).toContain('class="logo"');
  });

  it("never prints discount reason or prep notes; discount is amount only", () => {
    const html = receiptHtml(receiptPrintData(receiptFixture(), DEFAULT_PRINT_SETTINGS));
    expect(html).not.toContain("SECRET DISCOUNT REASON");
    expect(html).not.toContain("SECRET PREP NOTE");
    expect(html).toContain("Discount");
    expect(html).toMatch(/−.*410/);
    expect(html).not.toContain("(10%)");
  });

  it("hides the logo when policy says so and uses the branch footer", () => {
    const html = receiptHtml(
      receiptPrintData(receiptFixture(), {
        ...DEFAULT_PRINT_SETTINGS,
        showLogoOnReceipt: false,
        receiptFooterText: "Shukriya! Visit again.",
      }),
    );
    expect(html).not.toContain('class="logo"');
    expect(html).toContain("Shukriya! Visit again.");
    expect(html).toContain("Khan Foods"); // name is always text
  });

  it("labels Takeaway and Walk-in as Pickup", () => {
    for (const orderType of [0, 1, "Takeaway", "WalkIn"]) {
      const html = receiptHtml(
        receiptPrintData(
          receiptFixture({ orderType, deliveryAddress: null, deliveryInstructions: null }),
          DEFAULT_PRINT_SETTINGS,
        ),
      );
      expect(html).toContain("Pickup");
      expect(html).not.toContain("Deliver to:");
      expect(html).not.toContain("Ring the bell");
    }
  });

  it("shows the dine-in table prominently with its section", () => {
    const html = receiptHtml(
      receiptPrintData(
        receiptFixture({
          orderType: 3,
          tableName: "Table 4",
          sectionName: "Family hall",
          deliveryAddress: null,
          deliveryInstructions: null,
        }),
        DEFAULT_PRINT_SETTINGS,
      ),
    );
    expect(html).toContain('class="table-line center"');
    expect(html).toContain("Dine-in · Table 4");
    expect(html).toContain("Family hall");
  });

  it("formats paisa totals with two decimals and whole rupees without", () => {
    const html = receiptHtml(
      receiptPrintData(
        receiptFixture({ total: 1798.5, outstandingAmount: 1798.5, subtotal: 1798 }),
        DEFAULT_PRINT_SETTINGS,
      ),
    );
    expect(html).toMatch(/1,798\.50/);
    expect(html).toMatch(/1,798(?!\.50)/);
  });

  it("escapes user text and marks name/note fields dir=auto", () => {
    const html = receiptHtml(
      receiptPrintData(
        receiptFixture({
          storeName: '<script>alert("x")</script>',
          customerName: "احمد <b>Khan</b>",
          notes: 'a & "b"',
        }),
        DEFAULT_PRINT_SETTINGS,
      ),
    );
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("احمد &lt;b&gt;Khan&lt;/b&gt;");
    expect(html).toContain("a &amp; &quot;b&quot;");
    expect(html).toContain('dir="auto"');
  });

  it("survives long names, long instructions and many items", () => {
    const longName = "Very Long Restaurant Name ".repeat(6).trim();
    const items = Array.from({ length: 25 }, (_, i) => ({
      id: `i${i}`,
      menuItemId: `m${i}`,
      productName: `Item number ${i} with a fairly long descriptive name`,
      quantity: 1,
      unitPrice: 100,
      lineTotal: 100,
      modifiers: [],
    }));
    const html = receiptHtml(
      receiptPrintData(
        receiptFixture({
          storeName: longName,
          deliveryInstructions: "Please call on arrival and wait near the gate. ".repeat(8),
          items,
        }),
        DEFAULT_PRINT_SETTINGS,
      ),
    );
    expect(html).toContain(longName);
    expect(html).toContain("Item number 24");
    expect(html.match(/class="item"/g)).toHaveLength(25);
  });

  it("shows paid/refunded honestly after a refund", () => {
    const html = receiptHtml(
      receiptPrintData(
        receiptFixture({
          paymentStatus: 4, // Refunded
          amountPaid: 4021,
          amountRefunded: 1000,
          outstandingAmount: 1000,
        }),
        DEFAULT_PRINT_SETTINGS,
      ),
    );
    expect(html).toContain("Refunded");
    expect(html).toMatch(/−.*1,000/);
    expect(html).toContain("Still to pay");
  });
});

describe("kitchen ticket template", () => {
  it("prints order, branch, customer name, items, prep notes — no money/phone/address/instructions", () => {
    const html = kitchenTicketHtml(kitchenTicketFromReceipt(receiptFixture()));
    expect(html).toContain("KITCHEN");
    expect(html).toContain("DK-main-20261220-0042");
    expect(html).toContain("Main Branch");
    expect(html).toContain("Ayesha Khan"); // name kept for calling pickup
    expect(html).toContain("2 × Zinger Burger (Large)");
    expect(html).toContain("Extra cheese");
    expect(html).not.toContain("80"); // no modifier price delta
    expect(html).toContain("In this deal — make: 6 × Burger · 6 × Drink");
    expect(html).toContain("Note: No onion");
    expect(html).toContain("Prep: SECRET PREP NOTE");
    expect(html).toContain("Order note: Less spicy please");
    expect(html).not.toContain("0321 5551234");
    expect(html).not.toContain("House 4");
    expect(html).not.toContain("Ring the bell");
    expect(html).not.toContain("TOTAL");
    expect(html).not.toMatch(/4,021/);
    expect(html).not.toContain("Cash on delivery");
  });

  it("shows the dine-in table large and Pickup for takeaway", () => {
    const dineIn = kitchenTicketHtml(
      kitchenTicketFromReceipt(
        receiptFixture({ orderType: 3, tableName: "Table 9", sectionName: "Roof" }),
      ),
    );
    expect(dineIn).toContain('class="kitchen-table"');
    expect(dineIn).toContain("Dine-in · Table 9");
    const pickup = kitchenTicketHtml(
      kitchenTicketFromReceipt(receiptFixture({ orderType: 0 })),
    );
    expect(pickup).toContain("Pickup");
  });

  it("renders from the queue DTO with the board branch name", () => {
    const order: KitchenOrder = {
      id: "ko1",
      orderNumber: "DK-main-101",
      orderType: 3,
      status: 1,
      customerName: "Guest One",
      tableName: "Table 2",
      notes: "Serve together",
      createdAtUtc: "2026-12-20T10:30:00Z",
      items: [
        {
          id: "ki1",
          menuItemId: "m1",
          productName: "Karahi",
          quantity: 1,
          unitPrice: 1200,
          lineTotal: 1200,
          modifiers: [],
          prepNotes: "Half done",
        },
      ],
    };
    const html = kitchenTicketHtml(kitchenTicketFromQueue(order, "Main Branch"));
    expect(html).toContain("DK-main-101");
    expect(html).toContain("Main Branch");
    expect(html).toContain("Dine-in · Table 2");
    expect(html).toContain("Prep: Half done");
    expect(html).not.toMatch(/1,200/);
  });
});

describe("print document widths", () => {
  it("designs 72mm printable on 80mm paper and 48mm on 58mm", () => {
    expect(printableWidthMm(80)).toBe(72);
    expect(printableWidthMm(58)).toBe(48);
    const doc80 = buildPrintDocument("<p>x</p>", 80, "Receipt");
    const doc58 = buildPrintDocument("<p>x</p>", 58, "Receipt");
    expect(doc80).toContain("@page { size: 80mm 297mm; margin: 0; }");
    expect(doc80).toContain(".ticket { width: 72mm; }");
    expect(doc80).toContain('class="paper-80"');
    expect(doc58).toContain("@page { size: 58mm 297mm; margin: 0; }");
    expect(doc58).toContain(".ticket { width: 48mm; }");
    expect(doc58).toContain('class="paper-58"');
    // size:80mm auto is invalid and must never be emitted.
    expect(doc80).not.toContain("size: 80mm auto");
    expect(pageRule(80, 123.2)).toBe("@page { size: 80mm 124mm; margin: 0; }");
    expect(pxToMm(96)).toBeCloseTo(25.4);
  });

  it("escapes the document title", () => {
    expect(buildPrintDocument("<p>x</p>", 80, "<b>Receipt</b>")).toContain(
      "<title>&lt;b&gt;Receipt&lt;/b&gt;</title>",
    );
    expect(escapeHtml(`a&<>"'`)).toBe("a&amp;&lt;&gt;&quot;&#39;");
  });
});

describe("test prints", () => {
  it("carry a TEST banner and branch identity when known", () => {
    const receipt = receiptHtml(
      testReceiptData({ storeName: "Khan Foods", branchName: "Main Branch" }),
    );
    expect(receipt).toContain("TEST PRINT — not a real order");
    expect(receipt).toContain("Khan Foods");
    expect(receipt).toContain("Main Branch");
    const kitchen = kitchenTicketHtml(testKitchenData({ branchName: "Main Branch" }));
    expect(kitchen).toContain("TEST PRINT — not a real order");
    expect(kitchen).toContain("Dine-in · Table 1");
    // Device-settings test print invents no shop identity.
    expect(receiptHtml(testReceiptData())).toContain("Your shop");
  });
});

describe("structural omission + numeric coercion (review F-1/F-2)", () => {
  it("receipt items carry no prepNotes field; kitchen items carry no money", () => {
    const receipt = receiptPrintData(receiptFixture(), DEFAULT_PRINT_SETTINGS);
    expect(receipt.items[0]).not.toHaveProperty("prepNotes");
    const kitchen = kitchenTicketFromReceipt(receiptFixture());
    expect(kitchen.items[0]).not.toHaveProperty("unitPrice");
    expect(kitchen.items[0]).not.toHaveProperty("lineTotal");
    expect(kitchen.items[0]!.modifiers[0]).not.toHaveProperty("priceDelta");
    expect(kitchen.items[0]!.prepNotes).toBe("SECRET PREP NOTE");
  });

  it("coerces numeric interpolations so a contract break cannot inject markup", () => {
    expect(printNumber(2)).toBe("2");
    expect(printNumber(2.5)).toBe("2.5");
    expect(printNumber(Number.NaN)).toBe("0");
    const evil = '<script>alert("x")</script>' as unknown as number;
    const html = receiptHtml(
      receiptPrintData(
        receiptFixture({
          taxRatePercent: evil,
          items: [
            {
              id: "i1",
              menuItemId: "m1",
              productName: "Burger",
              quantity: evil,
              unitPrice: 100,
              lineTotal: 100,
              modifiers: [],
            },
          ],
        }),
        DEFAULT_PRINT_SETTINGS,
      ),
    );
    expect(html).not.toContain("<script>");
    expect(html).toContain("Tax (0%)");
    expect(html).toContain("0 × Burger");
  });
});

describe("Printing documents (D-173)", () => {
  const receiptDoc: ReceiptPrintDocument = {
    orderId: "o1", branchId: "b1", orderNumber: "DK-main-20261220-0042",
    storeName: "Khan Foods", branchName: "Main Branch",
    storeLogoUrl: "/media/files/logo.png", storePhone: "0300 1111111",
    branchPhone: "0300 2222222", branchAddress: "Main Road, Mirpur",
    branchTimezone: "Asia/Karachi", orderType: "Takeaway",
    orderStatus: "Completed", paymentStatus: "Paid",
    paymentIntent: "CashAtCounter", tableName: null, sectionName: null,
    customerName: "Ayesha Khan", customerPhone: "0321 5551234",
    deliveryAddress: null, deliveryInstructions: null, notes: null,
    items: [{
      productName: "Zinger Burger", variantName: "Large", quantity: 2,
      unitPrice: 550, lineTotal: 1100, notes: "No onion",
      modifiers: [{ name: "Extra cheese", priceDelta: 80 }],
      isDeal: false, dealComponents: [],
    }],
    subtotal: 1100, discountAmount: 0, taxRatePercent: 0, taxAmount: 0,
    serviceChargeRatePercent: 0, serviceChargeAmount: 0, deliveryCharge: 0,
    total: 1100, currency: "PKR", amountPaid: 1100, amountRefunded: 0,
    outstandingAmount: 0, createdAtUtc: "2026-12-20T10:30:00Z",
    settings: {
      branchId: "b1", receiptPrintingEnabled: true,
      kitchenPrintingEnabled: true, showLogoOnReceipt: false,
      receiptFooterText: "Shukriya!",
    },
  };

  it("receipt document renders Pickup, honours document policy, no prep/reason fields", () => {
    const data = receiptPrintDataFromDocument(receiptDoc);
    expect(data.logoUrl).toBeNull(); // showLogoOnReceipt false in the document
    expect(data.footerText).toBe("Shukriya!");
    expect(data.items[0]).not.toHaveProperty("prepNotes");
    const html = receiptHtml(data);
    expect(html).toContain("Pickup");
    expect(html).toContain("Zinger Burger");
    expect(html).toContain("Shukriya!");
    expect(html).not.toContain("SECRET");
  });

  it("kitchen document renders prep notes and carries no money/contact", () => {
    const kitchenDoc: KitchenPrintDocument = {
      orderId: "o1", branchId: "b1", orderNumber: "DK-main-20261220-0042",
      branchName: "Main Branch", branchTimezone: "Asia/Karachi",
      orderType: "WalkIn", tableName: null, sectionName: null,
      customerName: "Ayesha Khan", notes: null,
      items: [{
        productName: "Zinger Burger", variantName: "Large", quantity: 2,
        notes: "No onion", prepNotes: "Extra crispy",
        modifiers: [{ name: "Extra cheese" }],
        isDeal: false, dealComponents: [],
      }],
      createdAtUtc: "2026-12-20T10:30:00Z", kitchenPrintingEnabled: true,
    };
    const data = kitchenTicketFromDocument(kitchenDoc);
    expect(data.items[0]).not.toHaveProperty("unitPrice");
    expect(data.items[0]!.modifiers[0]).not.toHaveProperty("priceDelta");
    const html = kitchenTicketHtml(data);
    expect(html).toContain("Pickup");
    expect(html).toContain("Prep: Extra crispy");
    expect(html).not.toContain("0321");
    expect(html).not.toContain("550");
  });
});
