import os, asyncio, logging
from html import escape
from fastapi import HTTPException
from dotenv import load_dotenv
from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode
from aiogram import Bot, Dispatcher, F
from aiogram.filters import CommandStart, Command
from aiogram.filters.command import CommandObject
from aiogram.types import Message, InlineKeyboardMarkup, InlineKeyboardButton, WebAppInfo, PreCheckoutQuery, CallbackQuery
from aiogram.enums import ParseMode
from aiogram.client.default import DefaultBotProperties

load_dotenv()
TOKEN=os.getenv("BOT_TOKEN","")
WEBAPP_URL=os.getenv("WEBAPP_URL","")
FULLSCREEN_MAIN_APP=os.getenv("FULLSCREEN_MAIN_APP", "0").strip()=="1"
ADMIN_IDS={int(x.strip()) for x in os.getenv("ADMIN_TG_IDS","").split(",") if x.strip()}
if not TOKEN:
    raise RuntimeError("Укажи BOT_TOKEN в .env")

# Импортируем ту же функцию, которой пользуется API, чтобы начисления были идемпотентными.
import sys
PROJECT_ROOT=os.path.abspath(os.path.join(os.path.dirname(__file__),".."))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0,PROJECT_ROOT)
from backend.main import add_stars_from_payment, init_db, APP_BUILD, get_cases, case_quote, open_case, CaseOpenBody, FREE_CASE_CHANNEL_URL
from backend.case_odds import TIER_LABELS, LuckTier
from bot.launch import main_app_url, main_app_available

bot=Bot(TOKEN,default=DefaultBotProperties(parse_mode=ParseMode.HTML))
dp=Dispatcher()

@dp.message(CommandStart())
async def start(message:Message, command:CommandObject):
    payload=command.args or ""
    parts=urlsplit(WEBAPP_URL)
    params=[(k,v) for k,v in parse_qsl(parts.query,keep_blank_values=True) if k!="v"]
    params.append(("v",APP_BUILD))
    if payload and payload.startswith("ref_"):
        params=[(k,v) for k,v in params if k!="startapp"]
        params.append(("startapp",payload))
    url=urlunsplit(parts._replace(query=urlencode(params)))
    buttons = [[InlineKeyboardButton(text="☁️ Открыть Cloude Case",web_app=WebAppInfo(url=url))]]
    try:
        me = await bot.get_me()
        if main_app_available(me, FULLSCREEN_MAIN_APP):
            buttons = [[InlineKeyboardButton(text="☁️ Открыть Cloude Case", url=main_app_url(me.username, payload))]]
    except Exception:
        logging.exception("Не удалось проверить Main Mini App; оставляем обычную кнопку запуска")
    buttons.append([InlineKeyboardButton(text="Подписаться на канал", url=FREE_CASE_CHANNEL_URL)])
    keyboard=InlineKeyboardMarkup(inline_keyboard=buttons)
    await message.answer(
        "☁️ <b>Добро пожаловать в CloudeGift!</b>\n\n"
        "Открывай кейсы, собирай Telegram Gifts и пробуй игровые режимы.\n"
        "Твой инвентарь и баланс будут доступны в Mini App.\n\n"
        "Для начала игры обязательна подписка на канал.",
        reply_markup=keyboard
    )

@dp.pre_checkout_query()
async def pre_checkout(query:PreCheckoutQuery):
    payload=query.invoice_payload.split("|")
    valid=False
    try:
        valid=(len(payload)>=4 and payload[0]=="deposit" and int(payload[1])==query.from_user.id
               and int(payload[2])==query.total_amount and query.currency=="XTR")
    except Exception:
        valid=False
    await query.answer(ok=valid,error_message=None if valid else "Счёт не прошёл проверку. Откройте пополнение заново.")

@dp.message(F.successful_payment)
async def successful_payment(message:Message):
    payment=message.successful_payment
    if not payment or payment.currency!="XTR":
        return
    try:
        credited=add_stars_from_payment(
            tg_id=message.from_user.id,
            amount=payment.total_amount,
            charge_id=payment.telegram_payment_charge_id,
            payload=payment.invoice_payload
        )
        if credited:
            await message.answer(f"✅ На баланс CloudeGift зачислено <b>{payment.total_amount} ⭐</b>.")
        else:
            await message.answer("Этот платёж уже был зачислен.")
    except Exception:
        logging.exception("Не удалось обработать Telegram Stars payment")
        await message.answer("Платёж получен Telegram, но возникла ошибка зачисления. Напиши в поддержку.")

@dp.message(Command("cases"))
async def paid_cases_menu(message: Message):
    if message.chat.type != "private":
        await message.answer("Откройте список кейсов в личном чате с ботом.")
        return
    cases = await asyncio.to_thread(get_cases)
    buttons = [[InlineKeyboardButton(text=f"{c['name']} · {c['price_stars']} ⭐", callback_data=f"caseq:{c['id']}")] for c in cases if c['price_stars'] > 0]
    await message.answer("Выберите кейс. До открытия будут показаны все ваши действующие шансы.", reply_markup=InlineKeyboardMarkup(inline_keyboard=buttons))


@dp.callback_query(F.data.startswith("caseq:"))
async def paid_case_quote(callback: CallbackQuery):
    if not isinstance(callback.message, Message) or callback.message.chat.type != "private" or callback.message.chat.id != callback.from_user.id:
        await callback.answer("Откройте кейс в своём личном чате.", show_alert=True)
        return
    case_id = callback.data.split(":", 1)[1]
    try:
        quote = await asyncio.to_thread(case_quote, case_id, 1, {"tg_id": callback.from_user.id})
    except HTTPException as exc:
        await callback.answer(str(exc.detail), show_alert=True)
        return
    except Exception:
        logging.exception("Case quote failed")
        await callback.answer("Не удалось получить шансы. Попробуйте позже.", show_alert=True)
        return
    lines = [f"<b>{escape(quote['case_name'])}</b> · {quote['price']} ⭐", escape(quote['tier_label']),
             f"Шанс приза выше ставки: <b>{quote['win_chance_pct']}%</b>", f"RTP по каталогу: {quote['rtp_pct']}%", "", "<b>Все призы:</b>"]
    for item in quote['items']:
        lines.append(f"{escape(item['outcome_id'])} · {item['payout']} ⭐ — {escape(item['chance_pct'])}%")
    lines.extend(["", "Вероятности зафиксированы в одноразовой квоте на срок до 2 минут. RTP не гарантирует возврат."])
    keyboard = InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text=f"Открыть за {quote['price']} ⭐", callback_data=f"caseo:{case_id}:{quote['quote_id']}")],
        [InlineKeyboardButton(text="Обновить шансы", callback_data=f"caseq:{case_id}")],
        [InlineKeyboardButton(text="Подписаться на канал", url=FREE_CASE_CHANNEL_URL)]])
    await callback.answer()
    await callback.message.answer("\n".join(lines), reply_markup=keyboard)


@dp.callback_query(F.data.startswith("caseo:"))
async def paid_case_open(callback: CallbackQuery):
    if not isinstance(callback.message, Message) or callback.message.chat.type != "private" or callback.message.chat.id != callback.from_user.id:
        await callback.answer("Эта квота принадлежит другому аккаунту.", show_alert=True)
        return
    try:
        _, case_id, quote_id = callback.data.split(":", 2)
        result = await asyncio.to_thread(open_case, case_id, CaseOpenBody(quote_id=quote_id), {"tg_id": callback.from_user.id})
    except HTTPException as exc:
        await callback.answer(str(exc.detail), show_alert=True)
        return
    except Exception:
        logging.exception("Case open failed")
        await callback.answer("Не удалось получить результат. Проверьте баланс и инвентарь.", show_alert=True)
        return
    await callback.answer("Результат получен")
    try:
        await callback.message.edit_reply_markup(reply_markup=None)
    except Exception:
        logging.warning("Could not remove consumed quote buttons")
    await callback.message.answer(f"<b>{escape(result['gift']['name'])}</b> · {result['payout']} ⭐\n"
        f"Шанс этого приза: {escape(result['chance_pct'])}%\n"
        f"Режим: {escape(TIER_LABELS[LuckTier(result['tier'])])}\nБаланс: {result['new_balance']} ⭐")


@dp.message(Command("admin"))
async def admin(message:Message):
    if message.from_user.id not in ADMIN_IDS:
        await message.answer("Нет доступа.")
        return
    await message.answer(f"Панель администратора: {WEBAPP_URL}")

@dp.message(Command("help"))
async def help_cmd(message:Message):
    await message.answer("Поддержка CloudeGift: @cloudegift")

async def main():
    logging.basicConfig(level=logging.INFO)
    init_db()
    await dp.start_polling(bot)

if __name__=="__main__":
    asyncio.run(main())
