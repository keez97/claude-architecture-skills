from decimal import Decimal

from app.jobs import pricing


def test_single_line_with_tax():
    line = pricing.price_line(pricing.line_input(2, 4250), discount_bp=0, tax_rate_bp=2000)
    assert line.gross_cents == 8500
    assert line.tax_cents == 1700
    assert line.total_cents == 10200


def test_discount_is_taken_before_tax():
    line = pricing.price_line(pricing.line_input(1, 10000), discount_bp=1000, tax_rate_bp=2000)
    assert line.discount_cents == 1000
    assert line.net_cents == 9000
    assert line.tax_cents == 1800


def test_untaxed_lines_carry_no_tax():
    totals = pricing.price_lines(
        [pricing.line_input(1, 5000), pricing.line_input(1, 2000, taxable=False)], 0, 2000
    )
    assert totals.subtotal_cents == 7000
    assert totals.tax_cents == 1000
    assert totals.total_cents == 8000


def test_fractional_quantities_round_half_up():
    line = pricing.price_line(pricing.line_input(Decimal("1.25"), 6499), 0, 0)
    assert line.gross_cents == 8124


def test_labour_is_billed_in_quarter_hours_with_a_minimum():
    assert pricing.billable_minutes(20) == 60
    assert pricing.billable_minutes(61) == 75
    assert pricing.billable_minutes(90) == 90
    assert pricing.labour_line(100, 6000)["quantity"] == 1.75


def test_deposit_is_a_share_of_the_total():
    assert pricing.deposit_due(123456, 2500) == 30864
